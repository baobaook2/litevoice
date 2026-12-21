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
    savedRooms: "litevoice_saved_rooms"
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
    savedRooms: loadSavedRooms(), // [{ code: "ABCD", title: "..." }]

    ws: null,
    selfId: null,
    roomCode: null,
    roomType: null, // "temp" | "saved"
    roomTitle: "",
    muted: false,
    deafened: false,
    pttActive: false,

    rawStream: null,
    processedStream: null,
    audioCtx: null,
    micGainNode: null,

    members: new Map(),
    peers: new Map(),
    selfAnalyser: null,
    selfDataArray: null,
    vadTimer: null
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
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2300);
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
      empty.textContent = "Chưa có phòng cố định nào. Hãy tạo phòng mới hoặc tham gia bằng mã 4 chữ cái để tự động ghim vào đây.";
      wrap.appendChild(empty);
      sideWrap.classList.add("hidden");
      return;
    }

    sideWrap.classList.remove("hidden");

    for (const r of state.savedRooms) {
      // Thẻ ở trang chủ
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
      rmBtn.textContent = "✕";
      rmBtn.addEventListener("click", () => {
        removeSavedRoomLocal(r.code);
        showToast(`Đã gỡ phòng ${r.code} khỏi máy`);
      });

      actions.appendChild(joinBtn);
      actions.appendChild(rmBtn);
      card.appendChild(info);
      card.appendChild(actions);
      wrap.appendChild(card);

      // Mục chuyển nhanh ở sidebar khi đang trong phòng
      const li = document.createElement("li");
      li.className = `sidebar-member clickable${state.roomCode === r.code ? " active-room" : ""}`;
      li.addEventListener("click", () => {
        if (state.roomCode !== r.code) {
          enterRoomFlow({ type: "join-room", roomCode: r.code });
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

  async function initMicrophone() {
    stopMicrophone();

    const constraints = {
      video: false,
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(state.micId ? { deviceId: { exact: state.micId } } : {})
      }
    };

    try {
      state.rawStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      state.rawStream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    }

    const ctx = await ensureAudioContext();
    const src = ctx.createMediaStreamSource(state.rawStream);
    const gainNode = ctx.createGain();
    gainNode.gain.value = state.micVol / 100;

    const dest = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;

    src.connect(gainNode);
    gainNode.connect(dest);
    gainNode.connect(analyser);

    state.micGainNode = gainNode;
    state.processedStream = dest.stream;
    state.selfAnalyser = analyser;
    state.selfDataArray = new Uint8Array(analyser.frequencyBinCount);

    applyMicEnabled();
  }

  function stopMicrophone() {
    if (state.rawStream) {
      state.rawStream.getTracks().forEach((t) => t.stop());
      state.rawStream = null;
    }
    state.processedStream = null;
    state.micGainNode = null;
    state.selfAnalyser = null;
    state.selfDataArray = null;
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
    $("dock-mute-icon").textContent = micOff ? "🔇" : "🎤";

    $("toggle-deafen-btn").classList.toggle("active-off", state.deafened);
    $("dock-deafen-btn").classList.toggle("active-off", state.deafened);
    $("dock-deafen-label").textContent = state.deafened ? "Bật loa" : "Tắt loa";
    $("dock-deafen-icon").textContent = state.deafened ? "🔕" : "🎧";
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
      spanBadges.textContent = m.deafened ? "🔕" : m.muted ? "🔇" : "";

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

  async function handleSignal(fromId, data) {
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
    if (!peerObj) return;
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

  function applySpeakerSettings() {
    for (const peerObj of state.peers.values()) {
      peerObj.audioEl.muted = state.deafened;
      peerObj.audioEl.volume = state.deafened ? 0 : state.speakerVol / 100;
      if (state.speakerId && typeof peerObj.audioEl.setSinkId === "function") {
        peerObj.audioEl.setSinkId(state.speakerId).catch(() => {});
      }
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
            // Dọn peer cũ nếu đang chuyển trực tiếp từ phòng đã lưu khác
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
            $("stage-room-name").textContent = `🔊 ${state.roomTitle}`;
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
            await handleSignal(msg.fromId, msg.data);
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
    $("setting-server").value = state.serverUrl;
    await populateDeviceSelects();
    $("settings-modal").classList.remove("hidden");
  }

  function closeSettings() {
    $("settings-modal").classList.add("hidden");
  }

  async function saveSettings(e) {
    e.preventDefault();
    const newName = $("setting-name").value.trim().slice(0, 32);
    if (!newName) return;

    const prevName = state.name;
    const prevMicId = state.micId;
    const prevServer = state.serverUrl;

    state.name = newName;
    state.micId = $("setting-mic").value;
    state.speakerId = $("setting-speaker").value;
    state.micVol = Number($("setting-mic-vol").value);
    state.speakerVol = Number($("setting-spk-vol").value);
    state.mode = $("setting-mode").value;
    state.serverUrl = $("setting-server").value.trim() || getDefaultServerUrl();

    localStorage.setItem(STORAGE_KEYS.name, state.name);
    localStorage.setItem(STORAGE_KEYS.micId, state.micId);
    localStorage.setItem(STORAGE_KEYS.speakerId, state.speakerId);
    localStorage.setItem(STORAGE_KEYS.micVol, String(state.micVol));
    localStorage.setItem(STORAGE_KEYS.speakerVol, String(state.speakerVol));
    localStorage.setItem(STORAGE_KEYS.mode, state.mode);
    localStorage.setItem(STORAGE_KEYS.serverUrl, state.serverUrl);

    if (state.micGainNode) state.micGainNode.gain.value = state.micVol / 100;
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

    if (state.roomCode && prevMicId !== state.micId) {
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

    $("copy-code-btn").addEventListener("click", async () => {
      if (!state.roomCode) return;
      try {
        await navigator.clipboard.writeText(state.roomCode);
        showToast(`Đã copy mã phòng: ${state.roomCode}`);
      } catch {
        showToast(`Mã phòng: ${state.roomCode}`);
      }
    });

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

    $("toggle-chat-btn").addEventListener("click", () => {
      $("view-room").classList.toggle("chat-closed");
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
