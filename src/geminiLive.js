import { GoogleGenAI, Modality } from '@google/genai';
import { logProcurementRequirement, saveBuyerProfile } from './supabaseClient';

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

function floatTo16BitPCM(float32Array) {
  const out = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ArrayToBase64(int16Array) {
  const bytes = new Uint8Array(int16Array.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToInt16Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

/** Naive linear-interpolation resampler -- fine for speech, not hi-fi audio. */
function resample(float32Array, fromRate, toRate) {
  if (fromRate === toRate) return float32Array;
  const ratio = fromRate / toRate;
  const newLength = Math.round(float32Array.length / ratio);
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcIndex = i * ratio;
    const i0 = Math.floor(srcIndex);
    const i1 = Math.min(i0 + 1, float32Array.length - 1);
    const frac = srcIndex - i0;
    result[i] = float32Array[i0] * (1 - frac) + float32Array[i1] * frac;
  }
  return result;
}

export class VoiceAgent {
  constructor({ onStatus, onTranscript, onError }) {
    this.onStatus = onStatus || (() => {});
    this.onTranscript = onTranscript || (() => {});
    this.onError = onError || (() => {});

    this.session = null;
    this.micStream = null;
    this.audioContext = null;
    this.processorNode = null;
    this.playbackContext = null;
    this.nextPlaybackTime = 0;
    this.micEnabled = true;
  }

  async connect() {
    this.onStatus('Requesting a session token...');
    const res = await fetch('/.netlify/functions/token', { method: 'POST' });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Token request failed (${res.status}): ${text}`);
    }
    const { token, model } = await res.json();
    if (!token) throw new Error('No token returned by /.netlify/functions/token');

    this.onStatus('Connecting to Gemini Live...');
    const ai = new GoogleGenAI({ apiKey: token });

    this.session = await ai.live.connect({
      model,
      config: { responseModalities: [Modality.AUDIO] },
      callbacks: {
        onopen: () => this.onStatus('Connected'),
        onmessage: (message) => this._handleMessage(message),
        onerror: (e) => this.onError(e?.message || String(e)),
        onclose: () => this.onStatus('Disconnected'),
      },
    });

    await this._startMic();
    this._setupPlayback();
  }

  async _startMic() {
    this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = this.audioContext.createMediaStreamSource(this.micStream);

    // ScriptProcessorNode is deprecated but universally supported and far
    // simpler to ship correctly than a separate AudioWorklet module file.
    const bufferSize = 4096;
    this.processorNode = this.audioContext.createScriptProcessor(bufferSize, 1, 1);

    this.processorNode.onaudioprocess = (event) => {
      if (!this.micEnabled || !this.session) return;
      const input = event.inputBuffer.getChannelData(0);
      const resampled = resample(input, this.audioContext.sampleRate, INPUT_SAMPLE_RATE);
      const pcm16 = floatTo16BitPCM(resampled);
      const base64 = int16ArrayToBase64(pcm16);
      try {
        this.session.sendRealtimeInput({
          audio: { data: base64, mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` },
        });
      } catch (e) {
        this.onError(`Failed to send audio: ${e.message || e}`);
      }
    };

    source.connect(this.processorNode);
    // Some browsers require the processor connected to a destination to keep running.
    this.processorNode.connect(this.audioContext.destination);
  }

  _setupPlayback() {
    this.playbackContext = new (window.AudioContext || window.webkitAudioContext)({
      sampleRate: OUTPUT_SAMPLE_RATE,
    });
    this.nextPlaybackTime = this.playbackContext.currentTime;
  }

  _playPcmChunk(base64) {
    const int16 = base64ToInt16Array(base64);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 0x8000;

    const buffer = this.playbackContext.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(float32, 0);

    const source = this.playbackContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.playbackContext.destination);

    const startAt = Math.max(this.nextPlaybackTime, this.playbackContext.currentTime);
    source.start(startAt);
    this.nextPlaybackTime = startAt + buffer.duration;
  }

  async _handleMessage(message) {
    // Audio + text output from the model.
    const parts = message?.serverContent?.modelTurn?.parts || [];
    for (const part of parts) {
      if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/')) {
        this._playPcmChunk(part.inlineData.data);
      }
      if (part.text) {
        this.onTranscript(part.text, 'bot');
      }
    }

    // Input transcription (what the user said), when enabled by the model config.
    if (message?.serverContent?.inputTranscription?.text) {
      this.onTranscript(message.serverContent.inputTranscription.text, 'user');
    }

    // Tool calls from Gemini -> run them against Supabase -> send the result back.
    if (message?.toolCall?.functionCalls?.length) {
      const responses = [];
      for (const call of message.toolCall.functionCalls) {
        let result;
        try {
          if (call.name === 'log_procurement_requirement') {
            result = await logProcurementRequirement(call.args);
          } else if (call.name === 'save_buyer_profile') {
            result = await saveBuyerProfile(call.args);
          } else {
            result = { status: 'error', message: `Unknown tool: ${call.name}` };
          }
        } catch (e) {
          result = { status: 'error', message: e.message || String(e) };
        }
        responses.push({ id: call.id, name: call.name, response: result });
      }
      this.session.sendToolResponse({ functionResponses: responses });
    }
  }

  setMicEnabled(enabled) {
    this.micEnabled = enabled;
  }

  async disconnect() {
    try {
      this.session?.close();
    } catch (_) {
      /* ignore */
    }
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.processorNode?.disconnect();
    this.audioContext?.close();
    this.playbackContext?.close();
    this.session = null;
  }
}
