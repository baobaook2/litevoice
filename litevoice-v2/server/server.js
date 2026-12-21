const http = require("http");
const fs = require("fs");
const path = require("path");
const { randomInt, randomUUID } = require("crypto");
const WebSocket = require("ws");

const PORT = Number(process.env.PORT) || 8080;
const STATIC_DIR = path.resolve(__dirname, "../client/public");
const DATA_DIR = path.join(__dirname, "data");
const SAVED_ROOMS_FILE = path.join(DATA_DIR, "saved-rooms.json");

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

// Phòng tạm trên RAM: code (6 số) -> Map<peerId, peer>
const tempRooms = new Map();
// Phòng cố định lưu vĩnh viễn: code (4 chữ) -> { code, title, createdAt, ownerName }
const savedRoomMeta = new Map();
// Thành viên đang online trong phòng cố định: code (4 chữ) -> Map<peerId, peer>
const savedRoomPeers = new Map();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function loadSavedRooms() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(SAVED_ROOMS_FILE)) return;
    const raw = fs.readFileSync(SAVED_ROOMS_FILE, "utf8");
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && /^[A-Z]{4}$/.test(item.code)) {
          savedRoomMeta.set(item.code, {
            code: item.code,
            title: sanitizeTitle(item.title),
            createdAt: item.createdAt || Date.now(),
            ownerName: sanitizeName(item.ownerName)
          });
          savedRoomPeers.set(item.code, new Map());
        }
      }
    }
  } catch (err) {
    console.error("Không thể đọc file phòng đã lưu:", err.message);
  }
}

function persistSavedRooms() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const list = Array.from(savedRoomMeta.values());
    fs.writeFileSync(SAVED_ROOMS_FILE, JSON.stringify(list, null, 2), "utf8");
  } catch (err) {
    console.error("Không thể ghi file phòng đã lưu:", err.message);
  }
}

function generateTempCode() {
  for (let i = 0; i < 200; i++) {
    const code = String(randomInt(0, 1000000)).padStart(6, "0");
    if (!tempRooms.has(code)) return code;
  }
  throw new Error("Không thể tạo mã phòng tạm mới.");
}

function generateSavedCode() {
  for (let i = 0; i < 500; i++) {
    let code = "";
    for (let j = 0; j < 4; j++) {
      code += LETTERS[randomInt(0, LETTERS.length)];
    }
    if (!savedRoomMeta.has(code)) return code;
  }
  throw new Error("Không thể tạo mã phòng cố định mới.");
}

function getRoomPeerMap(code, roomType) {
  if (roomType === "saved") return savedRoomPeers.get(code) || null;
  return tempRooms.get(code) || null;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(roomCode, roomType, payload, excludePeerId = null) {
  const room = getRoomPeerMap(roomCode, roomType);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const [peerId, peer] of room.entries()) {
    if (peerId !== excludePeerId && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(raw);
    }
  }
}

function sanitizeName(name) {
  const clean = String(name || "").trim().slice(0, 32);
  return clean || "Ẩn danh";
}

function sanitizeTitle(title) {
  const clean = String(title || "").trim().slice(0, 40);
  return clean || "Phòng cố định";
}

function leaveCurrentRoom(ws) {
  const { roomCode, roomType, peerId } = ws;
  if (!roomCode || !roomType || !peerId) return;

  const room = getRoomPeerMap(roomCode, roomType);
  if (room) {
    room.delete(peerId);
    if (roomType === "temp" && room.size === 0) {
      tempRooms.delete(roomCode);
    } else if (room.size > 0) {
      broadcast(roomCode, roomType, { type: "peer-left", peerId });
    }
  }

  ws.roomCode = null;
  ws.roomType = null;
}

loadSavedRooms();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      tempRooms: tempRooms.size,
      savedRooms: savedRoomMeta.size
    }));
    return;
  }

  const safePath = path.normalize(urlPath === "/" ? "/index.html" : urlPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(STATIC_DIR, safePath);

  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

const wss = new WebSocket.Server({ server });

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      leaveCurrentRoom(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on("close", () => clearInterval(heartbeat));

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.peerId = randomUUID();
  ws.roomCode = null;
  ws.roomType = null;

  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return sendJson(ws, { type: "error", message: "Gói tin không hợp lệ." });
    }

    switch (msg.type) {
      // Tạo phòng tạm (mã 6 chữ số, tự xóa khi trống)
      case "create-temp-room":
      case "create-room": {
        leaveCurrentRoom(ws);
        let code;
        try {
          code = generateTempCode();
        } catch (err) {
          return sendJson(ws, { type: "error", message: err.message });
        }

        const name = sanitizeName(msg.name);
        const room = new Map();
        room.set(ws.peerId, {
          ws,
          name,
          muted: Boolean(msg.muted),
          deafened: Boolean(msg.deafened)
        });
        tempRooms.set(code, room);
        ws.roomCode = code;
        ws.roomType = "temp";

        sendJson(ws, {
          type: "room-joined",
          roomCode: code,
          roomType: "temp",
          roomTitle: `Phòng tạm #${code}`,
          selfId: ws.peerId,
          peers: []
        });
        break;
      }

      // Tạo phòng cố định kiểu Discord (mã 4 chữ cái A-Z, lưu vĩnh viễn)
      case "create-saved-room": {
        leaveCurrentRoom(ws);
        let code;
        try {
          code = generateSavedCode();
        } catch (err) {
          return sendJson(ws, { type: "error", message: err.message });
        }

        const name = sanitizeName(msg.name);
        const title = sanitizeTitle(msg.title || `Phòng của ${name}`);
        const meta = {
          code,
          title,
          createdAt: Date.now(),
          ownerName: name
        };
        savedRoomMeta.set(code, meta);
        persistSavedRooms();

        const room = new Map();
        room.set(ws.peerId, {
          ws,
          name,
          muted: Boolean(msg.muted),
          deafened: Boolean(msg.deafened)
        });
        savedRoomPeers.set(code, room);
        ws.roomCode = code;
        ws.roomType = "saved";

        sendJson(ws, {
          type: "room-joined",
          roomCode: code,
          roomType: "saved",
          roomTitle: title,
          selfId: ws.peerId,
          peers: []
        });
        break;
      }

      // Vào phòng (tự nhận diện 6 chữ số = phòng tạm, 4 chữ cái = phòng cố định)
      case "join-room": {
        const rawCode = String(msg.roomCode || "").trim().toUpperCase();
        let roomType = null;
        let room = null;
        let roomTitle = "";

        if (/^\d{6}$/.test(rawCode)) {
          roomType = "temp";
          room = tempRooms.get(rawCode);
          roomTitle = `Phòng tạm #${rawCode}`;
          if (!room) {
            return sendJson(ws, {
              type: "error",
              message: `Phòng tạm ${rawCode} không tồn tại hoặc đã đóng.`
            });
          }
        } else if (/^[A-Z]{4}$/.test(rawCode)) {
          roomType = "saved";
          const meta = savedRoomMeta.get(rawCode);
          if (!meta) {
            return sendJson(ws, {
              type: "error",
              message: `Phòng cố định ${rawCode} không tồn tại.`
            });
          }
          room = savedRoomPeers.get(rawCode);
          if (!room) {
            room = new Map();
            savedRoomPeers.set(rawCode, room);
          }
          roomTitle = meta.title;
        } else {
          return sendJson(ws, {
            type: "error",
            message: "Mã phòng phải là 6 chữ số (phòng tạm) hoặc 4 chữ cái A-Z (phòng cố định)."
          });
        }

        leaveCurrentRoom(ws);

        const existingPeers = [];
        for (const [peerId, peer] of room.entries()) {
          existingPeers.push({
            peerId,
            name: peer.name,
            muted: peer.muted,
            deafened: peer.deafened
          });
        }

        const name = sanitizeName(msg.name);
        const muted = Boolean(msg.muted);
        const deafened = Boolean(msg.deafened);

        room.set(ws.peerId, { ws, name, muted, deafened });
        ws.roomCode = rawCode;
        ws.roomType = roomType;

        sendJson(ws, {
          type: "room-joined",
          roomCode: rawCode,
          roomType,
          roomTitle,
          selfId: ws.peerId,
          peers: existingPeers
        });

        broadcast(
          rawCode,
          roomType,
          {
            type: "peer-joined",
            peer: { peerId: ws.peerId, name, muted, deafened }
          },
          ws.peerId
        );
        break;
      }

      case "delete-saved-room": {
        const code = String(msg.roomCode || "").trim().toUpperCase();
        if (!/^[A-Z]{4}$/.test(code) || !savedRoomMeta.has(code)) {
          return sendJson(ws, { type: "error", message: "Không tìm thấy phòng cố định để xóa." });
        }
        broadcast(code, "saved", { type: "room-deleted", roomCode: code });
        savedRoomMeta.delete(code);
        savedRoomPeers.delete(code);
        persistSavedRooms();
        sendJson(ws, { type: "saved-room-deleted", roomCode: code });
        break;
      }

      case "leave-room": {
        leaveCurrentRoom(ws);
        sendJson(ws, { type: "left-room" });
        break;
      }

      case "signal": {
        if (!ws.roomCode || !ws.roomType) return;
        const room = getRoomPeerMap(ws.roomCode, ws.roomType);
        if (!room) return;
        const target = room.get(msg.targetId);
        if (!target) return;

        sendJson(target.ws, {
          type: "signal",
          fromId: ws.peerId,
          data: msg.data
        });
        break;
      }

      case "rename": {
        if (!ws.roomCode || !ws.roomType) return;
        const room = getRoomPeerMap(ws.roomCode, ws.roomType);
        if (!room) return;
        const peer = room.get(ws.peerId);
        if (!peer) return;

        peer.name = sanitizeName(msg.name);
        broadcast(ws.roomCode, ws.roomType, {
          type: "peer-renamed",
          peerId: ws.peerId,
          name: peer.name
        });
        break;
      }

      case "state": {
        if (!ws.roomCode || !ws.roomType) return;
        const room = getRoomPeerMap(ws.roomCode, ws.roomType);
        if (!room) return;
        const peer = room.get(ws.peerId);
        if (!peer) return;

        peer.muted = Boolean(msg.muted);
        peer.deafened = Boolean(msg.deafened);
        broadcast(ws.roomCode, ws.roomType, {
          type: "peer-state",
          peerId: ws.peerId,
          muted: peer.muted,
          deafened: peer.deafened
        });
        break;
      }

      case "chat": {
        if (!ws.roomCode || !ws.roomType) return;
        const room = getRoomPeerMap(ws.roomCode, ws.roomType);
        if (!room) return;
        const peer = room.get(ws.peerId);
        if (!peer) return;

        const text = String(msg.text || "").trim().slice(0, 1000);
        if (!text) return;

        broadcast(ws.roomCode, ws.roomType, {
          type: "chat",
          peerId: ws.peerId,
          name: peer.name,
          text,
          ts: Date.now()
        });
        break;
      }

      default:
        break;
    }
  });

  ws.on("close", () => leaveCurrentRoom(ws));
});

server.listen(PORT, () => {
  console.log(`LiteVoice v2 server đang chạy tại http://localhost:${PORT} (Phòng cố định đã nạp: ${savedRoomMeta.size})`);
});
