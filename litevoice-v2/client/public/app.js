(() => {
  "use strict";

  const STORAGE_KEYS = {
    name: "litevoice_name",
    micId: "litevoice_mic_id",
    speakerId: "litevoice_speaker_id",
    micVol: "litevoice_mic_vol",
    speakerVol: "litevoice_speaker_vol",
    mode: "litevoice_mode",
    serverUrl: "litevoice_server_url",
    savedRooms: "litevoice_saved_rooms",
    noiseLevel: "litevoice_noise_level",
    noiseGate: "litevoice_noise_gate"
  };

  const ICE_CONFIG = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" }
    ]
  };

  const AVATAR_COLORS = [
    "#5865f2", "#3ba55d", "#faa61a", "#eb459e",
    "#ed4245", "#00b0f4", "#9b59b6", "#1abc9c"
  ];

  function getDefaultServerUrl() {
    const saved = localStorage.getItem(STORAGE_KEYS.serverUrl);
    if (saved) return saved;
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}`;
    }
    return "wss://litevoice.onrender.com";
  }

  function loadSavedRooms() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.savedRooms);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function saveRoomsLocal(list) {
    localStorage.setItem(STORAGE_KEYS.savedRooms, JSON.stringify(list));
  }

  const state = {
    name: localStorage.getItem(STORAGE_KEYS.name) || "",
    micId: localStorage.getItem(STORAGE_KEYS.micId) || "",
    speakerId: localStorage.getItem(STORAGE_KEYS.speakerId) || "",
    micVol: Number(localStorage.getItem(STORAGE_KEYS.micVol) ?? 100),
    speakerVol: Number(localStorage.getItem(STORAGE_KEYS.speakerVol) ?? 100),
    mode: localStorage.getItem(STORAGE_KEYS.mode) || "open",
    serverUrl: getDefaultServerUrl(),
    savedRooms: loadSavedRooms(),
    noiseLevel: localStorage.getItem(STORAGE_KEYS.noiseLevel) || "medium",
    noiseGate: Number(localStorage.getItem(STORAGE_KEYS.noiseGate) ?? 35),

    ws: null,
    selfId: null,
    roomCode: null,
    roomType: null,
    roomTitle: "",
    muted: false,
    deafened: false,
    pttActive: false,

    rawStream: null,
    processedStream: null,
    audioCtx: null,
    micGainNode: null,
    highpassNode: null,
    lowpassNode: null,
    gateGainNode: null,
    gateTimer: null,
    gateOpenUntil: 0,

    micTestActive: false,
    micTestOwnsMic: false,
    micTestLoopbackEl: null,
    micTestTimer: null,

    members: new Map(),
    peers: new Map(),
    selfAnalyser: null,
    selfDataArray: null,
    vadTimer: null,

    localScreenStream: null,
    screenPeers: new Map(),
    activeScreenSharerId: null
  };

  const $ = (id) => document.getElementById(id);

  const views = {
    onboarding: $("view-onboarding"),
    home: $("view-home"),
    room: $("view-room")
  };

  function showView(key) {
    Object.entries(views).forEach(([k, el]) => {
      el.classList.toggle("hidden", k !== key);
    });
  }

  let toastTimer = null;
  function showToast(text) {
    const el = $("toast");
    el.textContent = text;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  function avatarColor(seed) {
    let hash = 0;
    const s = String(seed || "?");
    for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  function firstLetter(name) {
    return (String(name || "?").trim()[0] || "?").toUpperCase();
  }

  function setHomeError(msg) {
    const el = $("home-error");
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function upsertSavedRoom(code, title) {
    const cleanCode = String(code || "").toUpperCase();
    if (!/^[A-Z]{4}$/.test(cleanCode)) return;
    const idx = state.savedRooms.findIndex((r) => r.code === cleanCode);
    const entry = { code: cleanCode, title: title || `Phòng ${cleanCode}` };
    if (idx >= 0) state.savedRooms[idx] = entry;
    else state.savedRooms.unshift(entry);
    saveRoomsLocal(state.savedRooms);
    renderSavedRooms();
  }

  function removeSavedRoomLocal(code) {
    state.savedRooms = state.savedRooms.filter((r) => r.code !== code);
    saveRoomsLocal(state.savedRooms);
    renderSavedRooms();
  }

  function renderSavedRooms() {
    const wrap = $("saved-rooms-list");
    const countEl = $("saved-count");
    const sideWrap = $("sidebar-saved-wrap");
    const sideList = $("sidebar-saved-list");

    countEl.textContent = String(state.savedRooms.length);
    wrap.innerHTML = "";
    sideList.innerHTML = "";

    if (state.savedRooms.length === 0) {
      const empty = document.createElement("div");
      empty.className = "saved-empty";
      empty.textContent = "Chưa có phòng cố định nào. Hãy tạo phòng mới hoặc tham gia bằng mã 4 chữ cái để ghim vào đây.";
      wrap.appendChild(empty);
      sideWrap.classList.add("hidden");
      return;
    }

    sideWrap.classList.remove("hidden");

    for (const r of state.savedRooms) {
      const card = document.createElement("div");
      card.className = "saved-item";

      const info = document.createElement("div");
      info.className = "saved-item-info";

      const title = document.createElement("div");
      title.className = "saved-item-title";
      title.textContent = r.title;

      const code = document.createElement("div");
      code.className = "saved-item-code";
      code.textContent = `Mã: ${r.code}`;

      info.appendChild(title);
      info.appendChild(code);

      const actions = document.createElement("div");
      actions.className = "saved-item-actions";

      const joinBtn = document.createElement("button");
      joinBtn.className = "btn btn-success btn-xs";
      joinBtn.textContent = "Vào";
      joinBtn.addEventListener("click", () => enterRoomFlow({ type: "join-room", roomCode: r.code }));

      const rmBtn = document.createElement("button");
      rmBtn.className = "btn btn-secondary btn-xs";
      rmBtn.title = "Gỡ khỏi danh sách đã lưu trên máy này";
      rmBtn.textContent = "Gỡ";
      rmBtn.addEventListener("click", () => {
        removeSavedRoomLocal(r.code);
        showToast(`Đã gỡ phòng ${r.code}`);
      });

      actions.appendChild(joinBtn);
      actions.appendChild(rmBtn);
      card.appendChild(info);
      card.appendChild(actions);
      wrap.appendChild(card);

      const li = document.createElement("li");
      li.className = `sidebar-member clickable${state.roomCode === r.code ? " active-room" : ""}`;
      li.addEventListener("click", () => {
        if (state.roomCode !== r.code) {
          enterRoomFlow({ type: "join-room", roomCode: r.code });
        } else if (isMobileLayout()) {
          $("view-room").classList.add("sidebar-closed");
          syncDrawerBackdrop();
        }
      });

      const dot = document.createElement("span");
      dot.className = "dot-avatar";
      dot.style.background = avatarColor(r.code);
      dot.textContent = "#";

      const name = document.createElement("span");
      name.className = "m-name";
      name.textContent = r.title;

      const badge = document.createElement("span");
      badge.className = "m-badges";
      badge.textContent = r.code;

      li.appendChild(dot);
      li.appendChild(name);
      li.appendChild(badge);
      sideList.appendChild(li);
    }
  }

  function updateHeaderUser() {
    $("home-user-name").textContent = state.name;
    const av = $("home-user-avatar");
    av.textContent = firstLetter(state.name);
    av.style.background = avatarColor(state.name);
    $("home-server-label").textContent = state.serverUrl;

    $("room-self-name").textContent = state.name;
    const rav = $("room-self-avatar");
    rav.textContent = firstLetter(state.name);
    rav.style.background = avatarColor(state.selfId || state.name);

    $("room-self-sub").textContent = state.deafened
      ? "Đã tắt loa"
      : state.muted
      ? "Đã tắt mic"
      : state.mode === "ptt"
      ? state.pttActive ? "Đang nói (PTT)" : "Giữ Space để nói"
      : "Mở mic tự do";
  }

  async function ensureAudioContext() {
    if (!state.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new AC();
    }
    if (state.audioCtx.state === "suspended") {
      await state.audioCtx.resume();
    }
    return state.audioCtx;
  }

  const NOISE_PROFILES = {
    off:    { hp: 20,  lp: 20000, ns: false, agc: false },
    low:    { hp: 85,  lp: 12000, ns: true,  agc: true },
    medium: { hp: 120, lp: 9000,  ns: true,  agc: true },
    high:   { hp: 165, lp: 6800,  ns: true,  agc: true }
  };

  function getNoiseGateThreshold() {
    // Ánh xạ slider 0..100% -> ngưỡng RMS 0..0.09
    return (Math.max(0, Math.min(100, state.noiseGate)) / 100) * 0.09;
  }

  function applyNoiseProfileNodes() {
    const profile = NOISE_PROFILES[state.noiseLevel] || NOISE_PROFILES.medium;
    if (state.highpassNode) state.highpassNode.frequency.value = profile.hp;
    if (state.lowpassNode) state.lowpassNode.frequency.value = profile.lp;
  }

  function startNoiseGateLoop() {
    stopNoiseGateLoop();
    state.gateTimer = setInterval(() => {
      if (!state.selfAnalyser || !state.selfDataArray || !state.gateGainNode) return;
      const rms = calcRms(state.selfAnalyser, state.selfDataArray);
      const threshold = getNoiseGateThreshold();
      const now = performance.now();

      if (threshold <= 0.001 || rms >= threshold) {
        state.gateOpenUntil = now + 180; // giữ mở thêm 180ms để không cụt đuôi câu
      }

      const target = now <= state.gateOpenUntil ? 1.0 : 0.0;
      const currentTime = state.audioCtx ? state.audioCtx.currentTime : 0;
      if (state.audioCtx) {
        state.gateGainNode.gain.setTargetAtTime(target, currentTime, target > 0 ? 0.01 : 0.06);
      } else {
        state.gateGainNode.gain.value = target;
      }
    }, 30);
  }

  function stopNoiseGateLoop() {
    if (state.gateTimer) {
      clearInterval(state.gateTimer);
      state.gateTimer = null;
    }
  }

  async function initMicrophone() {
    stopMicrophone();
    const profile = NOISE_PROFILES[state.noiseLevel] || NOISE_PROFILES.medium;

    const constraints = {
      video: false,
      audio: {
        echoCancellation: true,
        noiseSuppression: profile.ns,
        autoGainControl: profile.agc,
        ...(state.micId ? { deviceId: { exact: state.micId } } : {})
      }
    };

    try {
      state.rawStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      state.rawStream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          echoCancellation: true,
          noiseSuppression: profile.ns,
          autoGainControl: profile.agc
        }
      });
    }

    const ctx = await ensureAudioContext();
    const src = ctx.createMediaStreamSource(state.rawStream);

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = profile.hp;
    hp.Q.value = 0.7;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = profile.lp;
    lp.Q.value = 0.7;

    const gainNode = ctx.createGain();
    gainNode.gain.value = state.micVol / 100;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;

    const gateGain = ctx.createGain();
    gateGain.gain.value = 1.0;

    const dest = ctx.createMediaStreamDestination();

    // Chuỗi xử lý: Mic -> High-pass -> Low-pass -> Mic Gain -> Analyser -> Noise Gate -> WebRTC
    src.connect(hp);
    hp.connect(lp);
    lp.connect(gainNode);
    gainNode.connect(analyser);
    gainNode.connect(gateGain);
    gateGain.connect(dest);

    state.highpassNode = hp;
    state.lowpassNode = lp;
    state.micGainNode = gainNode;
    state.gateGainNode = gateGain;
    state.processedStream = dest.stream;
    state.selfAnalyser = analyser;
    state.selfDataArray = new Uint8Array(analyser.frequencyBinCount);

    startNoiseGateLoop();
    applyMicEnabled();
  }

  function stopMicrophone() {
    stopNoiseGateLoop();
    if (state.rawStream) {
      state.rawStream.getTracks().forEach((t) => t.stop());
      state.rawStream = null;
    }
    state.processedStream = null;
    state.micGainNode = null;
    state.highpassNode = null;
    state.lowpassNode = null;
    state.gateGainNode = null;
    state.selfAnalyser = null;
    state.selfDataArray = null;
  }

  function updateGateMarkerUI() {
    const val = Number($("setting-gate").value);
    $("setting-gate-val").textContent = `${val}%`;
    const marker = $("mic-meter-gate");
    if (marker) marker.style.left = `${Math.min(100, val)}%`;
  }

  function setMicTestLoopback(enabled) {
    if (!enabled || !state.processedStream) {
      if (state.micTestLoopbackEl) {
        state.micTestLoopbackEl.srcObject = null;
        state.micTestLoopbackEl.remove();
        state.micTestLoopbackEl = null;
      }
      return;
    }
    if (!state.micTestLoopbackEl) {
      const el = document.createElement("audio");
      el.autoplay = true;
      el.playsInline = true;
      el.volume = Math.max(0, Math.min(1, state.speakerVol / 100));
      if (state.speakerId && typeof el.setSinkId === "function") {
        el.setSinkId(state.speakerId).catch(() => {});
      }
      $("remote-audios").appendChild(el);
      state.micTestLoopbackEl = el;
    }
    state.micTestLoopbackEl.srcObject = state.processedStream;
    state.micTestLoopbackEl.play().catch(() => {});
  }

  async function startMicTest() {
    if (state.micTestActive) return stopMicTest();

    // Tạm áp dụng thông số đang chọn trong modal để test đúng ngay lập tức
    state.micId = $("setting-mic").value;
    state.noiseLevel = $("setting-noise-level").value;
    state.noiseGate = Number($("setting-gate").value);
    state.micVol = Number($("setting-mic-vol").value);

    const statusEl = $("mic-test-status");
    const btn = $("mic-test-btn");
    btn.disabled = true;

    try {
      if (!state.rawStream) {
        await initMicrophone();
        state.micTestOwnsMic = true;
      } else {
        applyNoiseProfileNodes();
        if (state.micGainNode) state.micGainNode.gain.value = state.micVol / 100;
        state.micTestOwnsMic = false;
      }

      state.micTestActive = true;
      btn.textContent = "Dừng test";
      btn.classList.remove("btn-secondary");
      btn.classList.add("btn-danger");
      statusEl.textContent = "Đang nghe mic...";
      statusEl.classList.add("active");

      setMicTestLoopback($("mic-test-loopback").checked);

      state.micTestTimer = setInterval(() => {
        if (!state.selfAnalyser || !state.selfDataArray) return;
        const rms = calcRms(state.selfAnalyser, state.selfDataArray);
        const pct = Math.min(100, Math.round((rms / 0.09) * 100));
        const gatePct = Number($("setting-gate").value);
        const bar = $("mic-meter-bar");
        if (bar) {
          bar.style.width = `${pct}%`;
          bar.classList.toggle("open", pct >= gatePct || gatePct === 0);
        }
        statusEl.textContent = pct >= gatePct && pct > 0 ? "Đang thu giọng nói" : "Đã chặn tạp âm nền";
      }, 50);
    } catch {
      statusEl.textContent = "Không mở được mic";
      statusEl.classList.remove("active");
      showToast("Vui lòng cấp quyền Micro để test.");
    } finally {
      btn.disabled = false;
    }
  }

  function stopMicTest() {
    if (state.micTestTimer) {
      clearInterval(state.micTestTimer);
      state.micTestTimer = null;
    }
    setMicTestLoopback(false);
    $("mic-test-loopback").checked = false;

    const bar = $("mic-meter-bar");
    if (bar) {
      bar.style.width = "0%";
      bar.classList.remove("open");
    }

    const btn = $("mic-test-btn");
    if (btn) {
      btn.textContent = "Bắt đầu test mic";
      btn.classList.remove("btn-danger");
      btn.classList.add("btn-secondary");
    }

    const statusEl = $("mic-test-status");
    if (statusEl) {
      statusEl.textContent = "Chưa bật";
      statusEl.classList.remove("active");
    }

    if (state.micTestOwnsMic && !state.roomCode) {
      stopMicrophone();
    }
    state.micTestOwnsMic = false;
    state.micTestActive = false;
  }

  function isTxEnabled() {
    if (state.muted || state.deafened) return false;
    if (state.mode === "ptt") return state.pttActive;
    return true;
  }

  function applyMicEnabled() {
    const enabled = isTxEnabled();
    if (state.processedStream) {
      state.processedStream.getAudioTracks().forEach((t) => { t.enabled = enabled; });
    }
    updateHeaderUser();
    updateControlButtons();
  }

  function updateControlButtons() {
    const micOff = state.muted || state.deafened;
    $("toggle-mute-btn").classList.toggle("active-off", micOff);
    $("dock-mute-btn").classList.toggle("active-off", micOff);
    $("dock-mute-label").textContent = micOff ? "Bật mic" : "Tắt mic";

    $("toggle-deafen-btn").classList.toggle("active-off", state.deafened);
    $("dock-deafen-btn").classList.toggle("active-off", state.deafened);
    $("dock-deafen-label").textContent = state.deafened ? "Bật loa" : "Tắt loa";

    const isSharing = Boolean(state.localScreenStream);
    $("dock-share-btn").classList.toggle("active-share", isSharing);
    $("dock-share-label").textContent = isSharing ? "Dừng share" : "Share";
  }

  function sendWs(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function broadcastState() {
    if (state.selfId && state.members.has(state.selfId)) {
      const self = state.members.get(state.selfId);
      self.muted = state.muted;
      self.deafened = state.deafened;
      renderMembers();
    }
    sendWs({ type: "state", muted: state.muted, deafened: state.deafened });
  }

  function calcRms(analyser, buf) {
    if (!analyser || !buf) return 0;
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / buf.length);
  }

  function startVadLoop() {
    stopVadLoop();
    state.vadTimer = setInterval(() => {
      let changed = false;

      if (state.selfId && state.members.has(state.selfId)) {
        const self = state.members.get(state.selfId);
        const speaking = isTxEnabled() && calcRms(state.selfAnalyser, state.selfDataArray) > 0.03;
        if (self.speaking !== speaking) {
          self.speaking = speaking;
          changed = true;
        }
      }

      for (const [peerId, peerObj] of state.peers.entries()) {
        const member = state.members.get(peerId);
        if (!member) continue;
        const speaking = !member.muted && !member.deafened && calcRms(peerObj.analyser, peerObj.dataArray) > 0.03;
        if (member.speaking !== speaking) {
          member.speaking = speaking;
          changed = true;
        }
      }

      if (changed) updateSpeakingClasses();
    }, 100);
  }

  function stopVadLoop() {
    if (state.vadTimer) {
      clearInterval(state.vadTimer);
      state.vadTimer = null;
    }
  }

  function updateSpeakingClasses() {
    for (const [id, m] of state.members.entries()) {
      const card = document.querySelector(`.member-card[data-peer-id="${id}"]`);
      if (card) card.classList.toggle("speaking", Boolean(m.speaking));
      const row = document.querySelector(`#sidebar-member-list .sidebar-member[data-peer-id="${id}"]`);
      if (row) row.classList.toggle("speaking", Boolean(m.speaking));
    }
  }

  function renderMembers() {
    const grid = $("members-grid");
    const sideList = $("sidebar-member-list");
    grid.innerHTML = "";
    sideList.innerHTML = "";

    $("member-count").textContent = String(state.members.size);

    for (const m of state.members.values()) {
      const isSelf = m.peerId === state.selfId;
      const displayName = isSelf ? `${m.name} (Bạn)` : m.name;
      const color = avatarColor(m.peerId);
      const letter = firstLetter(m.name);

      const card = document.createElement("div");
      card.className = `member-card${m.speaking ? " speaking" : ""}`;
      card.dataset.peerId = m.peerId;

      const badges = document.createElement("div");
      badges.className = "member-badges";
      if (state.activeScreenSharerId === m.peerId) {
        const b = document.createElement("span");
        b.className = "badge-pill";
        b.style.background = "rgba(35, 165, 90, 0.28)";
        b.style.color = "#6be099";
        b.textContent = "LIVE";
        badges.appendChild(b);
      }
      if (m.deafened) {
        const b = document.createElement("span");
        b.className = "badge-pill";
        b.textContent = "Tắt loa";
        badges.appendChild(b);
      } else if (m.muted) {
        const b = document.createElement("span");
        b.className = "badge-pill";
        b.textContent = "Mute";
        badges.appendChild(b);
      }

      const av = document.createElement("div");
      av.className = "avatar-lg";
      av.style.background = color;
      av.textContent = letter;

      const nameEl = document.createElement("div");
      nameEl.className = "member-card-name";
      nameEl.textContent = displayName;

      card.appendChild(badges);
      card.appendChild(av);
      card.appendChild(nameEl);
      grid.appendChild(card);

      const li = document.createElement("li");
      li.className = `sidebar-member${m.speaking ? " speaking" : ""}`;
      li.dataset.peerId = m.peerId;

      const dotAv = document.createElement("span");
      dotAv.className = "dot-avatar";
      dotAv.style.background = color;
      dotAv.textContent = letter;

      const spanName = document.createElement("span");
      spanName.className = "m-name";
      spanName.textContent = displayName;

      const spanBadges = document.createElement("span");
      spanBadges.className = "m-badges";
      const tags = [];
      if (state.activeScreenSharerId === m.peerId) tags.push("LIVE");
      if (m.deafened) tags.push("Loa tắt");
      else if (m.muted) tags.push("Mute");
      spanBadges.textContent = tags.join(" · ");

      li.appendChild(dotAv);
      li.appendChild(spanName);
      li.appendChild(spanBadges);
      sideList.appendChild(li);
    }
  }

  function createPeerConnection(peerId, isInitiator) {
    if (state.peers.has(peerId)) return state.peers.get(peerId);

    const pc = new RTCPeerConnection(ICE_CONFIG);
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = state.deafened ? 0 : state.speakerVol / 100;
    audioEl.muted = state.deafened;
    if (state.speakerId && typeof audioEl.setSinkId === "function") {
      audioEl.setSinkId(state.speakerId).catch(() => {});
    }
    $("remote-audios").appendChild(audioEl);

    const peerObj = { pc, audioEl, pendingCandidates: [], analyser: null, dataArray: null };
    state.peers.set(peerId, peerObj);

    if (state.processedStream) {
      state.processedStream.getAudioTracks().forEach((track) => {
        pc.addTrack(track, state.processedStream);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendWs({ type: "signal", targetId: peerId, data: { candidate: e.candidate } });
      }
    };

    pc.ontrack = async (e) => {
      const [remoteStream] = e.streams;
      if (!remoteStream) return;
      audioEl.srcObject = remoteStream;
      audioEl.play().catch(() => {});

      try {
        const ctx = await ensureAudioContext();
        const src = ctx.createMediaStreamSource(remoteStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        peerObj.analyser = analyser;
        peerObj.dataArray = new Uint8Array(analyser.frequencyBinCount);
      } catch {}
    };

    if (isInitiator) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => sendWs({ type: "signal", targetId: peerId, data: { sdp: offer } }))
        .catch(() => {});
    }

    return peerObj;
  }

  async function handleVoiceSignal(fromId, data) {
    let peerObj = state.peers.get(fromId);
    if (!peerObj) peerObj = createPeerConnection(fromId, false);
    const { pc } = peerObj;

    try {
      if (data.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (peerObj.pendingCandidates.length) {
          const c = peerObj.pendingCandidates.shift();
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        if (data.sdp.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWs({ type: "signal", targetId: fromId, data: { sdp: answer } });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
        } else {
          peerObj.pendingCandidates.push(data.candidate);
        }
      }
    } catch {}
  }

  function destroyPeer(peerId) {
    const peerObj = state.peers.get(peerId);
    if (peerObj) {
      try {
        peerObj.pc.onicecandidate = null;
        peerObj.pc.ontrack = null;
        peerObj.pc.close();
      } catch {}
      if (peerObj.audioEl) {
        peerObj.audioEl.srcObject = null;
        peerObj.audioEl.remove();
      }
      state.peers.delete(peerId);
    }
    destroyScreenPeer(peerId);
    if (state.activeScreenSharerId === peerId) {
      hideScreenStage();
    }
  }

  function showScreenStage(sharerId, stream) {
    state.activeScreenSharerId = sharerId;
    const isSelf = sharerId === state.selfId;
    const member = state.members.get(sharerId);
    const sharerName = isSelf ? "Bạn" : (member?.name || "Ai đó");

    const videoEl = $("screen-video");
    videoEl.srcObject = stream;
    videoEl.muted = isSelf || state.deafened;
    videoEl.volume = isSelf || state.deafened ? 0 : state.speakerVol / 100;
    videoEl.play().catch(() => {});

    $("screen-sharer-label").textContent = `${sharerName} đang chia sẻ màn hình`;
    $("screen-stop-btn").classList.toggle("hidden", !isSelf);
    $("screen-stage").classList.remove("hidden");
    document.querySelector(".voice-stage").classList.add("has-screen");
    renderMembers();
  }

  function hideScreenStage() {
    const videoEl = $("screen-video");
    videoEl.srcObject = null;
    $("screen-stage").classList.add("hidden");
    $("screen-stop-btn").classList.add("hidden");
    document.querySelector(".voice-stage").classList.remove("has-screen");
    state.activeScreenSharerId = null;
    renderMembers();
  }

  function createScreenPeer(peerId, isSender) {
    destroyScreenPeer(peerId);
    const pc = new RTCPeerConnection(ICE_CONFIG);
    const sp = { pc, pendingCandidates: [] };
    state.screenPeers.set(peerId, sp);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendWs({
          type: "signal",
          targetId: peerId,
          data: { screen: true, candidate: e.candidate }
        });
      }
    };

    if (isSender && state.localScreenStream) {
      state.localScreenStream.getTracks().forEach((track) => {
        pc.addTrack(track, state.localScreenStream);
      });
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => sendWs({
          type: "signal",
          targetId: peerId,
          data: { screen: true, sdp: offer }
        }))
        .catch(() => {});
    } else {
      pc.ontrack = (e) => {
        const [remoteStream] = e.streams;
        if (!remoteStream) return;
        showScreenStage(peerId, remoteStream);
      };
    }

    return sp;
  }

  function destroyScreenPeer(peerId) {
    const sp = state.screenPeers.get(peerId);
    if (!sp) return;
    try {
      sp.pc.onicecandidate = null;
      sp.pc.ontrack = null;
      sp.pc.close();
    } catch {}
    state.screenPeers.delete(peerId);
  }

  async function handleScreenSignal(fromId, data) {
    if (data.stopped) {
      destroyScreenPeer(fromId);
      if (state.activeScreenSharerId === fromId) {
        hideScreenStage();
        const m = state.members.get(fromId);
        showToast(`${m?.name || "Người dùng"} đã dừng chia sẻ màn hình`);
      }
      return;
    }

    let sp = state.screenPeers.get(fromId);
    if (!sp) sp = createScreenPeer(fromId, false);
    const { pc } = sp;

    try {
      if (data.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (sp.pendingCandidates.length) {
          const c = sp.pendingCandidates.shift();
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        if (data.sdp.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWs({
            type: "signal",
            targetId: fromId,
            data: { screen: true, sdp: answer }
          });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
        } else {
          sp.pendingCandidates.push(data.candidate);
        }
      }
    } catch {}
  }

  async function startScreenShare() {
    if (!state.roomCode) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast("Thiết bị hoặc trình duyệt này chưa hỗ trợ chia sẻ màn hình.");
      return;
    }
    if (state.localScreenStream) {
      stopScreenShare();
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
        audio: true
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 30 } },
          audio: false
        });
      } catch {
        return;
      }
    }

    state.localScreenStream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => stopScreenShare();
    }

    showScreenStage(state.selfId, stream);
    updateControlButtons();

    for (const peerId of state.peers.keys()) {
      createScreenPeer(peerId, true);
    }
  }

  function stopScreenShare(notifyPeers = true) {
    if (!state.localScreenStream) return;

    state.localScreenStream.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    state.localScreenStream = null;

    for (const peerId of Array.from(state.screenPeers.keys())) {
      if (notifyPeers) {
        sendWs({ type: "signal", targetId: peerId, data: { screen: true, stopped: true } });
      }
      destroyScreenPeer(peerId);
    }

    if (state.activeScreenSharerId === state.selfId) {
      hideScreenStage();
    }
    updateControlButtons();
  }

  function applySpeakerSettings() {
    for (const peerObj of state.peers.values()) {
      peerObj.audioEl.muted = state.deafened;
      peerObj.audioEl.volume = state.deafened ? 0 : state.speakerVol / 100;
      if (state.speakerId && typeof peerObj.audioEl.setSinkId === "function") {
        peerObj.audioEl.setSinkId(state.speakerId).catch(() => {});
      }
    }
    const videoEl = $("screen-video");
    if (state.activeScreenSharerId && state.activeScreenSharerId !== state.selfId) {
      videoEl.muted = state.deafened;
      videoEl.volume = state.deafened ? 0 : state.speakerVol / 100;
    }
  }

  function appendChatSystem(text) {
    const wrap = $("chat-messages");
    const div = document.createElement("div");
    div.className = "chat-sys";
    div.textContent = text;
    wrap.appendChild(div);
    wrap.scrollTop = wrap.scrollHeight;
  }

  function appendChatMessage(name, text, ts) {
    const wrap = $("chat-messages");
    const item = document.createElement("div");
    item.className = "chat-msg";

    const head = document.createElement("div");
    head.className = "chat-msg-head";

    const author = document.createElement("span");
    author.className = "chat-msg-author";
    author.textContent = name;

    const time = document.createElement("span");
    time.className = "chat-msg-time";
    time.textContent = new Date(ts || Date.now()).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

    head.appendChild(author);
    head.appendChild(time);

    const body = document.createElement("div");
    body.className = "chat-msg-body";

    const urlRegex = /(https?:\/\/[^\s]+)/g;
    for (const part of String(text || "").split(urlRegex)) {
      if (urlRegex.test(part)) {
        urlRegex.lastIndex = 0;
        const a = document.createElement("a");
        a.href = part;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = part;
        body.appendChild(a);
      } else {
        body.appendChild(document.createTextNode(part));
      }
    }

    item.appendChild(head);
    item.appendChild(body);
    wrap.appendChild(item);
    wrap.scrollTop = wrap.scrollHeight;
  }

  function connectWebSocket() {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(state.serverUrl);
      state.ws = ws;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error(`Không kết nối được tới server (${state.serverUrl}).`));
        }
      }, 6000);

      ws.onopen = () => {
        clearTimeout(timer);
        if (!settled) { settled = true; resolve(); }
      };

      ws.onerror = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new Error(`Lỗi kết nối tới server (${state.serverUrl}).`));
        }
      };

      ws.onclose = () => {
        clearTimeout(timer);
        if (state.roomCode) {
          cleanupRoomLocal();
          showView("home");
          setHomeError("Mất kết nối với signaling server.");
        }
      };

      ws.onmessage = async (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        switch (msg.type) {
          case "error":
            setHomeError(msg.message || "Có lỗi xảy ra.");
            if (!state.roomCode) stopMicrophone();
            break;

          case "room-joined": {
            stopScreenShare(false);
            hideScreenStage();
            for (const pid of Array.from(state.peers.keys())) destroyPeer(pid);
            state.members.clear();

            state.selfId = msg.selfId;
            state.roomCode = msg.roomCode;
            state.roomType = msg.roomType || "temp";
            state.roomTitle = msg.roomTitle || `Phòng #${msg.roomCode}`;

            if (state.roomType === "saved") {
              upsertSavedRoom(state.roomCode, state.roomTitle);
            }

            state.members.set(state.selfId, {
              peerId: state.selfId,
              name: state.name,
              muted: state.muted,
              deafened: state.deafened,
              speaking: false
            });

            for (const p of msg.peers || []) {
              state.members.set(p.peerId, { ...p, speaking: false });
            }

            $("room-type-label").textContent = state.roomType === "saved" ? "PHÒNG CỐ ĐỊNH (ĐÃ LƯU)" : "PHÒNG TẠM";
            $("room-title-text").textContent = state.roomTitle;
            $("room-code-text").textContent = state.roomCode;
            $("stage-room-name").textContent = state.roomTitle;
            $("stage-code-pill").textContent = state.roomCode;
            $("chat-messages").innerHTML = "";
            appendChatSystem(
              state.roomType === "saved"
                ? `Đã vào phòng cố định "${state.roomTitle}" (mã: ${state.roomCode}).`
                : `Đã vào phòng tạm #${state.roomCode}.`
            );

            setHomeError("");
            updateHeaderUser();
            updateControlButtons();
            renderSavedRooms();
            renderMembers();
            showView("room");
            setInitialRoomDrawers();
            startVadLoop();

            for (const p of msg.peers || []) createPeerConnection(p.peerId, true);
            break;
          }

          case "room-deleted":
            if (state.roomCode === msg.roomCode) {
              removeSavedRoomLocal(msg.roomCode);
              cleanupRoomLocal();
              showView("home");
              setHomeError(`Phòng ${msg.roomCode} đã bị xóa.`);
            }
            break;

          case "peer-joined": {
            const p = msg.peer;
            if (!p || p.peerId === state.selfId) return;
            state.members.set(p.peerId, { ...p, speaking: false });
            renderMembers();
            appendChatSystem(`${p.name} đã tham gia phòng.`);
            createPeerConnection(p.peerId, false);
            if (state.localScreenStream) {
              createScreenPeer(p.peerId, true);
            }
            break;
          }

          case "peer-left": {
            const m = state.members.get(msg.peerId);
            if (m) appendChatSystem(`${m.name} đã rời phòng.`);
            destroyPeer(msg.peerId);
            state.members.delete(msg.peerId);
            renderMembers();
            break;
          }

          case "peer-renamed": {
            const m = state.members.get(msg.peerId);
            if (m) {
              const oldName = m.name;
              m.name = msg.name;
              if (oldName !== msg.name) appendChatSystem(`${oldName} đã đổi tên thành ${msg.name}.`);
              if (state.activeScreenSharerId === msg.peerId) {
                $("screen-sharer-label").textContent = `${msg.name} đang chia sẻ màn hình`;
              }
              renderMembers();
            }
            break;
          }

          case "peer-state": {
            const m = state.members.get(msg.peerId);
            if (m) {
              m.muted = Boolean(msg.muted);
              m.deafened = Boolean(msg.deafened);
              renderMembers();
            }
            break;
          }

          case "signal":
            if (msg.data && msg.data.screen) {
              await handleScreenSignal(msg.fromId, msg.data);
            } else {
              await handleVoiceSignal(msg.fromId, msg.data);
            }
            break;

          case "chat":
            appendChatMessage(msg.name, msg.text, msg.ts);
            break;

          default:
            break;
        }
      };
    });
  }

  function cleanupRoomLocal() {
    stopVadLoop();
    stopScreenShare(false);
    hideScreenStage();
    for (const peerId of Array.from(state.peers.keys())) destroyPeer(peerId);
    state.members.clear();
    state.roomCode = null;
    state.roomType = null;
    state.roomTitle = "";
    state.selfId = null;
    state.pttActive = false;
    stopMicrophone();
  }

  async function enterRoomFlow(actionPayload) {
    setHomeError("");
    const btns = [$("create-saved-btn"), $("create-temp-btn"), $("join-room-btn")];
    btns.forEach((b) => { if (b) b.disabled = true; });

    try {
      await initMicrophone();
      await connectWebSocket();
      sendWs({
        ...actionPayload,
        name: state.name,
        muted: state.muted,
        deafened: state.deafened
      });
    } catch (err) {
      stopMicrophone();
      setHomeError(err.message || "Không thể mở micro hoặc kết nối server.");
    } finally {
      btns.forEach((b) => { if (b) b.disabled = false; });
    }
  }

  function leaveRoom() {
    stopScreenShare(true);
    if (state.roomCode) sendWs({ type: "leave-room" });
    cleanupRoomLocal();
    renderSavedRooms();
    showView("home");
    updateHeaderUser();
  }

  async function populateDeviceSelects() {
    const micSelect = $("setting-mic");
    const spkSelect = $("setting-speaker");
    micSelect.innerHTML = "";
    spkSelect.innerHTML = "";

    micSelect.appendChild(new Option("Mặc định hệ thống", ""));
    spkSelect.appendChild(new Option("Mặc định hệ thống", ""));

    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    for (const d of devices) {
      if (d.kind === "audioinput" && d.deviceId !== "default") {
        micSelect.appendChild(new Option(d.label || `Micro ${micSelect.length}`, d.deviceId));
      } else if (d.kind === "audiooutput" && d.deviceId !== "default") {
        spkSelect.appendChild(new Option(d.label || `Loa ${spkSelect.length}`, d.deviceId));
      }
    }

    micSelect.value = state.micId;
    spkSelect.value = state.speakerId;

    const supportsSink = typeof document.createElement("audio").setSinkId === "function";
    spkSelect.disabled = !supportsSink;
    $("speaker-hint").classList.toggle("hidden", supportsSink);
  }

  async function openSettings() {
    $("setting-name").value = state.name;
    $("setting-mic-vol").value = String(state.micVol);
    $("setting-mic-vol-val").textContent = `${state.micVol}%`;
    $("setting-spk-vol").value = String(state.speakerVol);
    $("setting-spk-vol-val").textContent = `${state.speakerVol}%`;
    $("setting-mode").value = state.mode;
    $("setting-noise-level").value = state.noiseLevel;
    $("setting-gate").value = String(state.noiseGate);
    updateGateMarkerUI();
    $("setting-server").value = state.serverUrl;
    await populateDeviceSelects();
    $("settings-modal").classList.remove("hidden");
  }

  function closeSettings() {
    stopMicTest();
    $("settings-modal").classList.add("hidden");
  }

  async function saveSettings(e) {
    e.preventDefault();
    const newName = $("setting-name").value.trim().slice(0, 32);
    if (!newName) return;

    stopMicTest();

    const prevName = state.name;
    const prevMicId = state.micId;
    const prevNoise = state.noiseLevel;
    const prevServer = state.serverUrl;

    state.name = newName;
    state.micId = $("setting-mic").value;
    state.speakerId = $("setting-speaker").value;
    state.micVol = Number($("setting-mic-vol").value);
    state.speakerVol = Number($("setting-spk-vol").value);
    state.mode = $("setting-mode").value;
    state.noiseLevel = $("setting-noise-level").value;
    state.noiseGate = Number($("setting-gate").value);
    state.serverUrl = $("setting-server").value.trim() || getDefaultServerUrl();

    localStorage.setItem(STORAGE_KEYS.name, state.name);
    localStorage.setItem(STORAGE_KEYS.micId, state.micId);
    localStorage.setItem(STORAGE_KEYS.speakerId, state.speakerId);
    localStorage.setItem(STORAGE_KEYS.micVol, String(state.micVol));
    localStorage.setItem(STORAGE_KEYS.speakerVol, String(state.speakerVol));
    localStorage.setItem(STORAGE_KEYS.mode, state.mode);
    localStorage.setItem(STORAGE_KEYS.noiseLevel, state.noiseLevel);
    localStorage.setItem(STORAGE_KEYS.noiseGate, String(state.noiseGate));
    localStorage.setItem(STORAGE_KEYS.serverUrl, state.serverUrl);

    if (state.micGainNode) state.micGainNode.gain.value = state.micVol / 100;
    applyNoiseProfileNodes();
    applySpeakerSettings();
    applyMicEnabled();
    updateHeaderUser();

    if (state.roomCode && prevName !== state.name) {
      sendWs({ type: "rename", name: state.name });
      if (state.selfId && state.members.has(state.selfId)) {
        state.members.get(state.selfId).name = state.name;
        renderMembers();
      }
    }

    if (state.roomCode && (prevMicId !== state.micId || prevNoise !== state.noiseLevel)) {
      try {
        await initMicrophone();
        const newTrack = state.processedStream?.getAudioTracks()[0];
        if (newTrack) {
          for (const peerObj of state.peers.values()) {
            const sender = peerObj.pc.getSenders().find((s) => s.track && s.track.kind === "audio");
            if (sender) await sender.replaceTrack(newTrack);
          }
        }
      } catch {
        showToast("Không thể chuyển sang micro vừa chọn.");
      }
    }

    if (!state.roomCode && prevServer !== state.serverUrl && state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }

    closeSettings();
    showToast("Đã lưu cài đặt");
  }

  function toggleFullscreenScreen() {
    const el = $("screen-video");
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  }

  async function copyCurrentRoomCode() {
    if (!state.roomCode) return;
    try {
      await navigator.clipboard.writeText(state.roomCode);
      showToast(`Đã copy mã phòng: ${state.roomCode}`);
    } catch {
      showToast(`Mã phòng: ${state.roomCode}`);
    }
  }

  function isMobileLayout() {
    return window.innerWidth <= 900;
  }

  function syncDrawerBackdrop() {
    const room = $("view-room");
    const backdrop = $("drawer-backdrop");
    const sidebarOpen = !room.classList.contains("sidebar-closed");
    const chatOpen = !room.classList.contains("chat-panel-hidden") && !room.classList.contains("chat-closed");
    $("toggle-chat-btn").classList.toggle("active-chat", chatOpen);
    if (isMobileLayout() && (sidebarOpen || chatOpen)) {
      backdrop.classList.remove("hidden");
    } else {
      backdrop.classList.add("hidden");
    }
  }

  function setInitialRoomDrawers() {
    const room = $("view-room");
    if (isMobileLayout()) {
      room.classList.add("sidebar-closed", "chat-closed");
    } else {
      room.classList.remove("sidebar-closed");
      room.classList.remove("chat-closed");
    }
    syncDrawerBackdrop();
  }

  function bindEvents() {
    $("onboarding-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("onboarding-name").value.trim().slice(0, 32);
      if (!name) return;
      state.name = name;
      localStorage.setItem(STORAGE_KEYS.name, name);
      updateHeaderUser();
      renderSavedRooms();
      showView("home");
    });

    $("create-saved-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = $("saved-room-title").value.trim().slice(0, 40);
      if (!title) return;
      enterRoomFlow({ type: "create-saved-room", title });
      $("saved-room-title").value = "";
    });

    $("create-temp-btn").addEventListener("click", () => {
      enterRoomFlow({ type: "create-temp-room" });
    });

    $("join-code-input").addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6);
    });

    $("join-room-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = $("join-code-input").value.trim().toUpperCase();
      if (!/^\d{6}$/.test(code) && !/^[A-Z]{4}$/.test(code)) {
        setHomeError("Mã phải gồm 4 chữ cái (A-Z) cho phòng cố định hoặc 6 chữ số cho phòng tạm.");
        return;
      }
      enterRoomFlow({ type: "join-room", roomCode: code });
    });

    $("copy-code-btn").addEventListener("click", copyCurrentRoomCode);
    $("stage-code-pill").addEventListener("click", copyCurrentRoomCode);

    const toggleMute = () => {
      state.muted = !state.muted;
      if (!state.muted && state.deafened) {
        state.deafened = false;
        applySpeakerSettings();
      }
      applyMicEnabled();
      broadcastState();
    };

    const toggleDeafen = () => {
      state.deafened = !state.deafened;
      applySpeakerSettings();
      applyMicEnabled();
      broadcastState();
    };

    $("toggle-mute-btn").addEventListener("click", toggleMute);
    $("dock-mute-btn").addEventListener("click", toggleMute);
    $("toggle-deafen-btn").addEventListener("click", toggleDeafen);
    $("dock-deafen-btn").addEventListener("click", toggleDeafen);

    $("dock-share-btn").addEventListener("click", startScreenShare);
    $("screen-stop-btn").addEventListener("click", () => stopScreenShare(true));
    $("screen-fullscreen-btn").addEventListener("click", toggleFullscreenScreen);
    $("screen-video").addEventListener("dblclick", toggleFullscreenScreen);

    $("leave-room-btn").addEventListener("click", leaveRoom);
    $("dock-leave-btn").addEventListener("click", leaveRoom);

    $("home-settings-btn").addEventListener("click", openSettings);
    $("room-settings-btn").addEventListener("click", openSettings);
    $("dock-settings-btn").addEventListener("click", openSettings);
    $("close-settings-btn").addEventListener("click", closeSettings);
    $("cancel-settings-btn").addEventListener("click", closeSettings);
    $("settings-form").addEventListener("submit", saveSettings);

    $("setting-mic-vol").addEventListener("input", (e) => {
      $("setting-mic-vol-val").textContent = `${e.target.value}%`;
    });
    $("setting-spk-vol").addEventListener("input", (e) => {
      $("setting-spk-vol-val").textContent = `${e.target.value}%`;
    });
    $("setting-gate").addEventListener("input", () => {
      state.noiseGate = Number($("setting-gate").value);
      updateGateMarkerUI();
    });
    $("setting-noise-level").addEventListener("change", () => {
      state.noiseLevel = $("setting-noise-level").value;
      applyNoiseProfileNodes();
    });
    $("setting-mic-vol").addEventListener("input", () => {
      if (state.micTestActive && state.micGainNode) {
        state.micGainNode.gain.value = Number($("setting-mic-vol").value) / 100;
      }
    });
    $("mic-test-btn").addEventListener("click", startMicTest);
    $("mic-test-loopback").addEventListener("change", (e) => {
      if (state.micTestActive) setMicTestLoopback(e.target.checked);
    });

    $("toggle-chat-btn").addEventListener("click", () => {
      const room = $("view-room");
      const willOpen = room.classList.contains("chat-closed");
      room.classList.toggle("chat-closed", !willOpen);
      if (willOpen && isMobileLayout()) {
        room.classList.add("sidebar-closed");
      }
      syncDrawerBackdrop();
    });

    $("close-chat-btn").addEventListener("click", () => {
      $("view-room").classList.add("chat-closed");
      syncDrawerBackdrop();
    });

    $("toggle-sidebar-btn").addEventListener("click", () => {
      const room = $("view-room");
      const willOpen = room.classList.contains("sidebar-closed");
      room.classList.toggle("sidebar-closed", !willOpen);
      if (willOpen && isMobileLayout()) {
        room.classList.add("chat-closed");
      }
      syncDrawerBackdrop();
    });

    $("close-sidebar-btn").addEventListener("click", () => {
      $("view-room").classList.add("sidebar-closed");
      syncDrawerBackdrop();
    });

    $("drawer-backdrop").addEventListener("click", () => {
      const room = $("view-room");
      room.classList.add("sidebar-closed", "chat-closed");
      syncDrawerBackdrop();
    });

    window.addEventListener("resize", () => {
      if (state.roomCode) syncDrawerBackdrop();
    });

    $("chat-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("chat-input");
      const text = input.value.trim();
      if (!text) return;
      sendWs({ type: "chat", text });
      input.value = "";
    });

    window.addEventListener("keydown", (e) => {
      if (state.mode !== "ptt" || !state.roomCode || e.code !== "Space") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      if (!state.pttActive) { state.pttActive = true; applyMicEnabled(); }
    });

    window.addEventListener("keyup", (e) => {
      if (state.mode !== "ptt" || e.code !== "Space") return;
      if (state.pttActive) { state.pttActive = false; applyMicEnabled(); }
    });

    window.addEventListener("blur", () => {
      if (state.pttActive) { state.pttActive = false; applyMicEnabled(); }
    });
  }

  function init() {
    bindEvents();
    updateHeaderUser();
    renderSavedRooms();
    if (!state.name) {
      showView("onboarding");
      $("onboarding-name").focus();
    } else {
      showView("home");
    }
  }

  init();
})();
