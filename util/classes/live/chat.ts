import { requiredElement as el } from '../../helpers/dom.ts';

interface User {
  uin: number;
  name: string;
}
interface Contact extends User {
  online: number;
  unread?: number;
}
interface Directory {
  users: Contact[];
  unread: number;
  online: number;
}
interface Message {
  id: number;
  sender: number;
  text: string;
  created: number;
}
interface HistoryPage {
  user: Contact;
  messages: Message[];
  more: boolean;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body
      ? { 'Content-Type': 'application/json', 'X-Home-Page': '1' }
      : {},
    body: body && JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok)
    throw Error(
      response.status === 429
        ? 'Too many requests. Try again in a minute.'
        : 'Connection failed.',
    );
  return response.json();
}

async function startSession() {
  // A site-specific random salt distinguishes otherwise identical browsers.
  // Never send raw browser properties or use the digest as a credential.
  const key = 'hp.chat.footprint';
  let footprint = localStorage.getItem(key);
  if (!footprint || !/^[a-f0-9]{64}$/.test(footprint)) {
    const input = [
      crypto.randomUUID(),
      navigator.language,
      navigator.platform,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ];
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(input)),
    );
    footprint = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    localStorage.setItem(key, footprint);
  }
  return api<User>('session', { footprint });
}

export class Messenger {
  private readonly win = el('chat');
  private readonly name = el<HTMLInputElement>('chatName');
  private readonly save = el<HTMLButtonElement>('chatSave');
  private readonly query = el<HTMLInputElement>('chatSearch');
  private readonly onlyOnline = el<HTMLInputElement>('chatOnline');
  private readonly text = el<HTMLTextAreaElement>('chatText');
  private readonly send = el<HTMLButtonElement>('chatSend');
  private readonly older = el<HTMLButtonElement>('chatOlder');
  private readonly history = el('chatHistory');
  private readonly log = el('chatLog');
  private readonly status = el('chatStatus');
  private readonly soundButton = el<HTMLButtonElement>('chatSound');
  private me?: User;
  private peer?: Contact;
  private events?: EventSource;
  private listVersion = 0;
  private threadVersion = 0;
  private refreshTimer = 0;
  private searchTimer = 0;
  private first = 0;
  private last = 0;
  private read = 0;
  private connecting = false;
  private sending = false;
  private drafts = new Map<number, string>();
  private audio?: AudioContext;
  private lastPing = -Infinity;
  private lastIncomingId = 0;

  init() {
    const unlock = () => void this.unlockAudio();
    document.addEventListener('pointerup', unlock, true);
    document.addEventListener('keydown', unlock, true);
    this.soundButton.onclick = () => void this.notify();
    this.win.addEventListener('window:open', () => {
      if (!this.me || this.events?.readyState === EventSource.CLOSED)
        void this.connect();
      else this.refresh();
    });
    globalThis.addEventListener('online', () => {
      if (!this.me || this.events?.readyState === EventSource.CLOSED)
        void this.connect();
    });
    this.win.addEventListener('window:focus', () => this.markRead());
    document.addEventListener('visibilitychange', () => this.markRead());
    globalThis.addEventListener('pagehide', () => {
      this.events?.close();
      void this.audio?.close();
      this.audio = undefined;
    });
    globalThis.addEventListener('pageshow', (event) => {
      if (event.persisted) void this.connect();
    });
    el('chatRetry').onclick = () => void this.connect();
    el('chatProfile').onsubmit = (event) => {
      event.preventDefault();
      void this.rename();
    };
    this.query.oninput = () => {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => void this.directory(), 180);
    };
    this.onlyOnline.onchange = () => void this.directory();
    this.older.onclick = () => void this.load(true);
    this.text.oninput = () => this.controls();
    this.text.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void this.submit();
      }
    };
    el('chatCompose').onsubmit = (event) => {
      event.preventDefault();
      void this.submit();
    };
    void this.connect();
  }

  private async unlockAudio() {
    if (this.audio?.state === 'running') return this.audio;
    try {
      if (!this.audio || this.audio.state === 'closed') {
        this.audio = new AudioContext();
      }
      const ctx = this.audio;
      if (ctx.state !== 'running') {
        this.soundButton.textContent = 'Enable sound';
        await ctx.resume();
      }
      if (ctx !== this.audio || ctx.state !== 'running') return;
      this.soundButton.textContent = 'Test sound';
      return ctx;
    } catch {
      this.soundButton.textContent = 'Enable sound';
    }
  }

  private async notify() {
    const requested = performance.now();
    const ctx = await this.unlockAudio();
    // A blocked resume can finish much later, on the next user gesture.
    if (!ctx || performance.now() - requested > 1500) return;
    if (requested - this.lastPing < 300) return;
    this.lastPing = requested;
    const now = ctx.currentTime + 0.025;
    const ping = ctx.createOscillator();
    const volume = ctx.createGain();
    ping.frequency.setValueAtTime(620, now);
    ping.frequency.exponentialRampToValueAtTime(1040, now + 0.055);
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(0.2, now + 0.008);
    volume.gain.exponentialRampToValueAtTime(0.09, now + 0.12);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    ping.connect(volume).connect(ctx.destination);
    ping.start(now);
    ping.stop(now + 0.36);
  }

  private controls() {
    this.text.disabled = !this.me || !this.peer;
    this.send.disabled =
      this.text.disabled || this.sending || !this.text.value.trim();
  }

  private failed(message = 'Messenger unavailable.') {
    this.status.textContent = message;
    el('chatRetry').hidden = false;
  }

  private async connect() {
    if (this.connecting) return;
    this.connecting = true;
    this.events?.close();
    el('chatRetry').hidden = true;
    this.status.textContent = 'Connecting…';
    try {
      const me = await (navigator.locks
        ? navigator.locks.request('hp.chat', startSession)
        : startSession());
      if (this.me && this.me.uin !== me.uin) {
        this.peer = undefined;
        this.lastIncomingId = 0;
        this.log.replaceChildren();
        this.text.value = '';
        this.drafts.clear();
        el('chatPeer').textContent = 'Select a contact';
        this.older.hidden = true;
      }
      this.me = me;
      this.name.value = me.name;
      this.name.disabled = this.save.disabled = false;
      el('chatUin').textContent = 'UIN ' + me.uin;
      this.controls();
      const events = new EventSource('/api/events');
      this.events = events;
      events.onopen = () => {
        this.status.textContent = 'Connected';
        el('chatRetry').hidden = true;
        this.refresh();
      };
      events.onerror = () =>
        this.failed(
          events.readyState === EventSource.CLOSED
            ? 'Session ended.'
            : 'Reconnecting…',
        );
      events.onmessage = (event) => {
        const { peer, read, incoming } = JSON.parse(event.data);
        if (read) {
          void this.directory();
          return;
        }
        if (peer || this.win.style.display !== 'none')
          this.refresh(peer, incoming);
      };
    } catch {
      this.failed();
    } finally {
      this.connecting = false;
    }
  }

  private refresh(peer?: number, incoming?: boolean) {
    if (!this.me) return;
    if (peer) {
      const visible =
        peer === this.peer?.uin && this.win.style.display !== 'none';
      if (incoming) void this.notify();
      // Earlier servers sent just {peer} for both directions. Share the
      // history request with the open thread and check who sent the message.
      if (visible || incoming === undefined) {
        const page = api<HistoryPage>('messages/' + peer);
        if (visible) void this.load(false, page);
        if (incoming === undefined) {
          const me = this.me.uin;
          void page.then(
            ({ messages }) => {
              const latest = messages.at(-1);
              if (
                me !== this.me?.uin ||
                latest?.sender !== peer ||
                latest.id <= this.lastIncomingId
              )
                return;
              this.lastIncomingId = latest.id;
              void this.notify();
            },
            () => this.failed(),
          );
        }
      }
    }
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = 0;
      void this.directory();
      if (!peer && this.peer && this.win.style.display !== 'none')
        void this.load();
    }, 100);
  }

  private async rename() {
    this.save.disabled = true;
    try {
      this.me = await api<User>('profile', { name: this.name.value });
      this.name.value = this.me.name;
      this.status.textContent = 'Name saved';
    } catch {
      this.status.textContent =
        'Use 1–28 letters, numbers, spaces or . _ - and apostrophes.';
    } finally {
      this.save.disabled = false;
    }
  }

  private async directory() {
    if (!this.me) return;
    const version = ++this.listVersion;
    const params = new URLSearchParams({
      q: this.query.value,
      online: this.onlyOnline.checked ? '1' : '0',
    });
    try {
      const data = await api<Directory>('users?' + params);
      if (version !== this.listVersion) return;
      el('onlineLabel').textContent = 'Online only (' + data.online + ')';
      el('background').classList.toggle('has-unread', data.unread > 0);
      el('chatTitle').textContent = data.unread
        ? 'Messenger (' + data.unread + ')'
        : 'Messenger';
      const list = el('chatUsers');
      list.replaceChildren();
      if (!data.users.length) list.textContent = 'No contacts found.';
      for (const user of data.users) {
        const row = document.createElement('button');
        const label = document.createElement('strong');
        label.textContent =
          user.name + (user.unread ? ' (' + user.unread + ')' : '');
        const detail = document.createElement('span');
        detail.textContent =
          user.uin + (user.online ? ' · Online' : ' · Offline');
        row.type = 'button';
        row.dataset.uin = String(user.uin);
        row.setAttribute('aria-pressed', String(user.uin === this.peer?.uin));
        row.classList.toggle('online', Boolean(user.online));
        row.append(label, detail);
        row.onclick = () => this.select(user);
        list.append(row);
      }
    } catch {
      if (version === this.listVersion) this.failed();
    }
  }

  private select(user: Contact) {
    if (this.peer?.uin === user.uin) return;
    if (this.peer) this.drafts.set(this.peer.uin, this.text.value);
    this.peer = user;
    for (const row of el('chatUsers').querySelectorAll('button'))
      row.setAttribute(
        'aria-pressed',
        String(row.dataset.uin === String(user.uin)),
      );
    this.text.value = this.drafts.get(user.uin) || '';
    this.log.replaceChildren();
    this.first = this.last = this.read = 0;
    this.older.hidden = true;
    el('chatPeer').textContent = user.name + ' · ' + user.uin;
    el('chatIntro').textContent = 'Loading…';
    el('chatIntro').hidden = false;
    this.controls();
    void this.load();
    if (matchMedia('(pointer: fine)').matches) this.text.focus();
  }

  private async load(earlier = false, pending?: Promise<HistoryPage>) {
    const peer = this.peer?.uin;
    if (!peer) return;
    const version = ++this.threadVersion;
    try {
      const page = await (pending ??
        api<HistoryPage>(
          'messages/' + peer + (earlier ? '?before=' + this.first : ''),
        ));
      if (version !== this.threadVersion || this.peer?.uin !== peer) return;
      this.peer = page.user;
      el('chatPeer').textContent =
        page.user.name +
        ' · ' +
        peer +
        (page.user.online ? ' · Online' : ' · Offline');
      const height = this.history.scrollHeight;
      const bottom =
        height - this.history.scrollTop - this.history.clientHeight < 35;
      const fragment = document.createDocumentFragment();
      // A long disconnect may leave a gap between the last two pages.
      if (
        !earlier &&
        page.more &&
        page.messages[0]?.id > this.last &&
        this.last
      ) {
        this.log.replaceChildren();
        this.first = this.last = 0;
      }
      if (!this.first || earlier) {
        this.first = page.messages[0]?.id || 0;
        this.older.hidden = !page.more;
      }
      for (const message of page.messages) {
        if (!earlier && message.id <= this.last) continue;
        const line = document.createElement('p');
        const heading = document.createElement('b');
        line.classList.toggle('mine', message.sender === this.me?.uin);
        heading.textContent =
          (message.sender === this.me?.uin ? 'Me' : page.user.name) +
          ' · ' +
          new Date(message.created).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
        line.append(heading, document.createTextNode(message.text));
        fragment.append(line);
        this.last = Math.max(this.last, message.id);
      }
      el('chatIntro').hidden = Boolean(this.last);
      el('chatIntro').textContent = 'No messages yet.';
      if (earlier) {
        this.log.prepend(fragment);
        this.history.scrollTop += this.history.scrollHeight - height;
      } else {
        this.log.append(fragment);
        if (bottom || page.messages.at(-1)?.sender === this.me?.uin)
          this.history.scrollTop = this.history.scrollHeight;
      }
      this.markRead();
    } catch {
      if (version === this.threadVersion) this.failed();
    }
  }

  private markRead() {
    const peer = this.peer?.uin;
    if (
      !peer ||
      this.last <= this.read ||
      document.hidden ||
      !this.win.classList.contains('active')
    )
      return;
    const through = this.last;
    this.read = through;
    void api('messages/' + peer + '/read', { through }).catch(() => {
      if (this.peer?.uin === peer) this.read = 0;
    });
  }

  private async submit() {
    const peer = this.peer?.uin;
    const text = this.text.value;
    if (!peer || !text.trim() || this.sending) return;
    this.sending = true;
    this.controls();
    try {
      await api('messages/' + peer, { text });
      if (this.drafts.get(peer) === text) this.drafts.delete(peer);
      if (this.peer?.uin === peer) {
        if (this.text.value === text) this.text.value = '';
        this.text.focus();
        await this.load();
      }
      this.status.textContent = 'Sent';
    } catch (error) {
      this.failed(error instanceof Error ? error.message : 'Message not sent.');
    } finally {
      this.sending = false;
      this.controls();
    }
  }
}
