import { VoiceAgent } from './geminiLive';

class App {
  constructor() {
    this.agent = null;
    this.isConnected = false;

    this.connectBtn = document.getElementById('connect-btn');
    this.micBtn = document.getElementById('mic-btn');
    this.micStatus = document.getElementById('mic-status');
    this.conversationLog = document.getElementById('conversation-log');
    this.eventsLog = document.getElementById('events-log');

    this.addConversationMessage(
      'Click Connect and allow microphone access to start talking with Ava.',
      'placeholder'
    );

    this.connectBtn.addEventListener('click', () => {
      if (this.isConnected) {
        this.disconnect();
      } else {
        this.connect();
      }
    });

    this.micEnabled = true;
    this.micBtn.addEventListener('click', () => {
      if (!this.agent) return;
      this.micEnabled = !this.micEnabled;
      this.agent.setMicEnabled(this.micEnabled);
      this.micStatus.textContent = this.micEnabled ? 'Mic is On' : 'Mic is Off';
    });
  }

  async connect() {
    this.connectBtn.disabled = true;
    this.agent = new VoiceAgent({
      onStatus: (msg) => {
        this.addEvent('status', msg);
        if (msg === 'Connected') this.onConnected();
        if (msg === 'Disconnected') this.onDisconnected();
      },
      onTranscript: (text, role) => this.addConversationMessage(text, role),
      onError: (msg) => this.addEvent('error', msg),
    });

    try {
      await this.agent.connect();
    } catch (e) {
      this.addEvent('error', e.message || String(e));
      this.connectBtn.disabled = false;
    }
  }

  async disconnect() {
    await this.agent?.disconnect();
    this.onDisconnected();
  }

  onConnected() {
    this.isConnected = true;
    this.connectBtn.disabled = false;
    this.connectBtn.textContent = 'Disconnect';
    this.connectBtn.classList.add('disconnect');
    this.micBtn.disabled = false;
  }

  onDisconnected() {
    this.isConnected = false;
    this.connectBtn.disabled = false;
    this.connectBtn.textContent = 'Connect';
    this.connectBtn.classList.remove('disconnect');
    this.micBtn.disabled = true;
  }

  addConversationMessage(text, role) {
    const el = document.createElement('div');
    el.className = `conversation-message ${role}`;
    if (role !== 'placeholder') {
      const roleLabel = document.createElement('div');
      roleLabel.className = 'role';
      roleLabel.textContent = role === 'user' ? 'You' : 'Ava';
      el.appendChild(roleLabel);
    }
    const textEl = document.createElement('div');
    textEl.textContent = text;
    el.appendChild(textEl);
    this.conversationLog.appendChild(el);
    this.conversationLog.scrollTop = this.conversationLog.scrollHeight;
  }

  addEvent(name, data) {
    const el = document.createElement('div');
    el.className = 'event-entry';
    const time = document.createElement('span');
    time.className = 'timestamp';
    time.textContent = new Date().toLocaleTimeString();
    const eventName = document.createElement('span');
    eventName.className = 'event-name';
    eventName.textContent = name;
    const eventData = document.createElement('span');
    eventData.className = 'event-data';
    eventData.textContent = typeof data === 'string' ? data : JSON.stringify(data);
    el.append(time, eventName, eventData);
    this.eventsLog.appendChild(el);
    this.eventsLog.scrollTop = this.eventsLog.scrollHeight;
  }
}

new App();
