const syncUI = Object.fromEntries([
  "open", "dialog", "close", "auth", "email", "password", "login", "create", "reset", "connected",
  "user", "import-panel", "import-summary", "import", "logout", "connection", "message"
].map(name => [name, document.getElementById(`sync-${name}`)]));

const seatSync = {
  store: null, user: null, status: "starting", records: new Map(),
  legacy: null, unreadable: [], busy: false, resumeRegistration: false, closeAfterLogin: false
};

function syncSearchMessage() {
  if (seatSync.status === "starting" || seatSync.status === "connecting") return "공유 좌석 정보를 불러오는 중입니다.";
  if (seatSync.status === "unavailable" || seatSync.status === "offline") return "공유 저장에 연결할 수 없습니다.";
  return "공유 좌석을 검색하려면 로그인하세요.";
}

function acceptSharedFloor(floor, record) {
  if (!record) return;
  const current = seatSync.records.get(floor);
  if (!current || record.revision >= current.revision) seatSync.records.set(floor, record);
}

function seatDataToImport() {
  return (seatSync.legacy ?? []).filter(({ floor, importId }) => !seatSync.records.get(floor)?.imports?.includes(importId));
}

async function scanLegacySeatData() {
  const legacy = [];
  const unreadable = [];
  for (const floor of [...floors.keys()].sort(codeOrder.compare)) {
    try {
      const layout = readLocalSeatData(floor);
      if (!layout.seats.length && !layout.customSpots.length && !layout.removedSpotIds.length && layout.objects === null) continue;
      const bytes = new TextEncoder().encode(JSON.stringify(layout));
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      const importId = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
      legacy.push({ floor, layout, importId });
    } catch {
      unreadable.push(floor);
    }
  }
  seatSync.legacy = legacy;
  seatSync.unreadable = unreadable;
  renderSeatSync();
  finishSeatLogin();
}

function renderSeatSync() {
  const { user, status, busy, unreadable } = seatSync;
  const pending = seatDataToImport();
  syncUI.open.textContent = user ? "계정" : "로그인";
  syncUI.auth.hidden = Boolean(user);
  syncUI.connected.hidden = !user;
  syncUI.user.textContent = user?.email ?? "";
  syncUI["import-panel"].hidden = !user || !pending.length;
  syncUI["import-summary"].textContent = pending.map(({ floor, layout }) =>
    layout.seats.length ? `${floor}층 ${layout.seats.length}석` : `${floor}층 편집 도면`).join(", ");
  const authLocked = !seatSync.store || busy || status === "starting";
  for (const key of ["login", "create", "reset", "email", "password"]) syncUI[key].disabled = authLocked;
  syncUI.import.disabled = busy || state.busy || status !== "ready";
  syncUI.logout.disabled = busy || state.busy;

  let connection = "";
  if (status === "starting" || status === "connecting") connection = "공유 저장에 연결하는 중입니다.";
  if (status === "unavailable" || status === "offline") connection = "공유 저장 연결을 확인하세요.";
  if (!connection && unreadable.length) {
    connection = `이 브라우저의 ${unreadable.map(floor => `${floor}층`).join(", ")} 저장 자료를 읽을 수 없습니다.`;
  }
  showMessage(syncUI.connection, connection);
}

function openSeatSync(resumeRegistration = false) {
  seatSync.resumeRegistration = resumeRegistration;
  seatSync.closeAfterLogin = false;
  showMessage(syncUI.message, "");
  renderSeatSync();
  if (!syncUI.dialog.open) syncUI.dialog.showModal();
}

function finishSeatLogin() {
  if (!seatSync.closeAfterLogin || seatSync.status !== "ready" || seatSync.busy || !seatSync.legacy) return;
  seatSync.closeAfterLogin = false;
  if (!seatDataToImport().length && !seatSync.unreadable.length && syncUI.dialog.open) syncUI.dialog.close();
}

function receiveSeatSync(next) {
  const changed = seatSync.user?.uid !== next.user?.uid;
  if (!changed) {
    for (const [floor, record] of next.records) {
      const current = seatSync.records.get(floor);
      if (current && current.revision > record.revision) next.records.set(floor, current);
    }
  }
  Object.assign(seatSync, next);
  if (changed && state.mode === "register") {
    if (state.busy) seatSync.returnToFind = true;
    else changeMode("find");
  }
  renderUpdatedSeatData();
  renderSeatSync();
  finishSeatLogin();
}

function sameSavedPosition(a, b) {
  return a.x === b.x && a.y === b.y && a.zone === b.zone && a.areaId === b.areaId;
}

function mergeLegacySeatData(floor, local, saved) {
  if (!saved) return { layout: local };
  const remote = validateSeatData(saved, floor);
  const conflict = { error: `${floor}층에 겹치는 좌석 번호나 도면 편집이 있습니다.` };
  if (local.objects !== null && remote.objects !== null &&
      JSON.stringify(local.objects) !== JSON.stringify(remote.objects)) return conflict;

  const customSpots = new Map(remote.customSpots.map(spot => [spot.id, spot]));
  for (const spot of local.customSpots) {
    const existing = customSpots.get(spot.id);
    if (existing) {
      if (!sameSavedPosition(existing, spot)) return conflict;
    } else {
      if ([...customSpots.values()].some(point => point.x === spot.x && point.y === spot.y)) return conflict;
      customSpots.set(spot.id, spot);
    }
  }

  const layout = {
    seats: [...remote.seats],
    customSpots: [...customSpots.values()],
    removedSpotIds: [...new Set([...remote.removedSpotIds, ...local.removedSpotIds])],
    objects: remote.objects ?? local.objects
  };
  const points = allSeatSpots(layout, floor);
  const ids = new Set(points.map(spot => spot.id));
  const originalIds = new Set([...allSeatSpots(local, floor), ...allSeatSpots(remote, floor)].map(spot => spot.id));
  if ([...remote.seats, ...local.seats].some(seat => originalIds.has(seat.spotId) && !ids.has(seat.spotId))) return conflict;

  const byCode = new Map(remote.seats.map(seat => [codeKey(seat.code), seat]));
  const byId = new Set(remote.seats.map(seat => seat.id));
  const occupied = new Set(remote.seats.map(seat => claimedSpotId(seat, points)).filter(Boolean));
  for (const seat of local.seats) {
    const key = codeKey(seat.code);
    const existing = byCode.get(key);
    if (existing) {
      if (!sameSavedPosition(existing, seat)) return conflict;
      continue;
    }
    const spotId = claimedSpotId(seat, points);
    if (byId.has(seat.id) || occupied.has(spotId)) return conflict;
    byId.add(seat.id);
    byCode.set(key, seat);
    if (spotId) occupied.add(spotId);
    layout.seats.push(seat);
  }
  layout.seats.sort((a, b) => codeOrder.compare(a.code, b.code));
  return { layout };
}

function seatAuthError(error) {
  switch (error.code) {
    case "auth/email-already-in-use": return "이미 등록된 이메일입니다. 로그인하세요.";
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password": return "이메일과 비밀번호를 확인하세요.";
    case "auth/weak-password": return "비밀번호를 6자 이상 입력하세요.";
    case "auth/invalid-email": return "이메일 주소를 확인하세요.";
    case "auth/too-many-requests": return "요청이 많습니다. 잠시 후 다시 시도하세요.";
    default: return "계정에 연결할 수 없습니다. 잠시 후 다시 시도하세요.";
  }
}

async function importLegacySeatData() {
  if (seatSync.status !== "ready" || seatSync.busy || state.busy) return;
  const pending = seatDataToImport();
  if (!pending.length) return;
  const userId = seatSync.user.uid;
  const imported = [];
  const failed = [];
  seatSync.busy = true;
  showMessage(syncUI.message, "기존 데이터를 옮기는 중입니다.");
  renderSeatSync();
  try {
    for (const { floor, layout, importId } of pending) {
      if (seatSync.user?.uid !== userId) return;
      try {
        const result = await seatSync.store.updateCloudFloor(userId, floor,
          saved => mergeLegacySeatData(floor, layout, saved), importId);
        if (seatSync.user?.uid !== userId) return;
        if (result.error) {
          failed.push(result.error);
        } else {
          acceptSharedFloor(floor, result.record);
          imported.push(`${floor}층`);
        }
      } catch {
        failed.push(`${floor}층 데이터를 옮길 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.`);
      }
    }
    const message = [imported.length ? `${imported.join(", ")} 데이터를 공유 저장으로 옮겼습니다.` : "", ...failed]
      .filter(Boolean).join(" ");
    showMessage(syncUI.message, message, failed.length ? "error" : "success");
    renderUpdatedSeatData();
  } finally {
    seatSync.busy = false;
    renderSeatSync();
  }
}

async function startSeatSync() {
  syncUI.open.addEventListener("click", () => openSeatSync());
  syncUI.close.addEventListener("click", () => syncUI.dialog.close());
  syncUI.dialog.addEventListener("close", () => {
    syncUI.password.value = "";
    if (seatSync.resumeRegistration && seatSync.status === "ready") changeMode("register");
    seatSync.resumeRegistration = false;
    seatSync.closeAfterLogin = false;
  });
  syncUI.auth.addEventListener("submit", async event => {
    event.preventDefault();
    if (!seatSync.store || seatSync.busy) return;
    seatSync.closeAfterLogin = true;
    seatSync.busy = true;
    showMessage(syncUI.message, "");
    renderSeatSync();
    try {
      await seatSync.store.authenticate(syncUI.email.value.trim(), syncUI.password.value, event.submitter === syncUI.create);
      syncUI.password.value = "";
    } catch (error) {
      seatSync.closeAfterLogin = false;
      showMessage(syncUI.message, seatAuthError(error), "error");
    } finally {
      seatSync.busy = false;
      renderSeatSync();
      finishSeatLogin();
    }
  });
  syncUI.reset.addEventListener("click", async () => {
    if (!seatSync.store || seatSync.busy || !syncUI.email.reportValidity()) return;
    seatSync.busy = true;
    renderSeatSync();
    try {
      await seatSync.store.resetPassword(syncUI.email.value.trim());
      showMessage(syncUI.message, "가입한 이메일로 비밀번호 재설정 안내를 요청했습니다.");
    } catch (error) {
      showMessage(syncUI.message, seatAuthError(error), "error");
    } finally {
      seatSync.busy = false;
      renderSeatSync();
    }
  });
  syncUI.logout.addEventListener("click", async () => {
    if (seatSync.busy || state.busy) return;
    seatSync.resumeRegistration = false;
    seatSync.busy = true;
    renderSeatSync();
    try {
      await seatSync.store.leaveAccount();
      syncUI.dialog.close();
    } catch {
      showMessage(syncUI.message, "로그아웃할 수 없습니다. 잠시 후 다시 시도하세요.", "error");
    } finally {
      seatSync.busy = false;
      renderSeatSync();
    }
  });
  syncUI.import.addEventListener("click", importLegacySeatData);

  renderSeatSync();
  void scanLegacySeatData();
  try {
    seatSync.store = await import("./cloud-store.js");
    seatSync.store.watchLayouts(receiveSeatSync);
  } catch {
    receiveSeatSync({ user: null, status: "unavailable", records: new Map() });
  }
}
