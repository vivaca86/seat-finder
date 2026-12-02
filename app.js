const storageKey = "seat-finder.floor-4.v1";
const spotStorageKey = "seat-finder.floor-4.custom-spots.v1";
const codeOrder = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
const legacyAreas = new Map(floorPlan.landmarkAreas.map(area => [area.id, area]));
const byId = id => document.getElementById(id);
const ui = {
  mode: byId("switch-mode"), modeLabel: byId("switch-mode-label"),
  registerPageTitle: byId("register-page-title"),
  findPanel: byId("find-panel"), searchForm: byId("search-form"), search: byId("search-code"),
  clearSearch: byId("clear-search"), searchMessage: byId("search-message"), result: byId("search-result"),
  registerPanel: byId("register-panel"), registerTitle: byId("register-title"),
  pickHintText: byId("pick-hint-text"), draftArea: byId("draft-area"), registerHelp: byId("register-help"),
  pickHint: byId("pick-hint"), registerForm: byId("register-form"), register: byId("register-code"),
  registerMessage: byId("register-message"), draftZone: byId("draft-zone"), draftLocation: byId("draft-location"),
  registerPrefix: byId("register-prefix"),
  save: byId("save-seat"), cancelEdit: byId("cancel-edit"), showDelete: byId("show-delete"),
  confirm: byId("delete-confirm"), deleteQuestion: byId("delete-question"),
  cancelDelete: byId("cancel-delete"), deleteSeat: byId("delete-seat"),
  registeredPanel: byId("registered-panel"), count: byId("registered-count"), registeredList: byId("registered-list"),
  mapPanel: byId("map-panel"), mapHeader: byId("map-header"), mapFooter: byId("map-footer"),
  stage: byId("map-stage"), canvas: byId("floor-map"), spotMessage: byId("spot-message"),
  startSpot: byId("start-spot"), spotActions: byId("spot-actions"),
  saveSpot: byId("save-spot"), cancelSpot: byId("cancel-spot"),
  zoomIn: byId("zoom-in"), zoomOut: byId("zoom-out"), reset: byId("map-reset"),
  storageMessage: byId("storage-message"), landmarkLegend: byId("landmark-legend")
};

const state = {
  mode: "find", seats: [], customSpots: [], selectedId: null, query: "", draft: null,
  placement: null, confirming: false, busy: false
};
const smallScreen = window.matchMedia("(max-width: 760px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const mapView = new MapView(ui.stage, byId("marker-layer"), {
  pick: pickSeatLocation,
  zoomChange(zoom, min, max) {
    ui.zoomIn.disabled = zoom >= max;
    ui.zoomOut.disabled = zoom <= min;
  }
});

function codeText(value) {
  return value.normalize("NFKC").trim().toUpperCase().replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ");
}

function codeKey(value) {
  return codeText(value).replace(/[\s-]/g, "");
}

function withoutZone(value) {
  return codeText(value).replace(/^4[ -]*[NS]/, "");
}

function checkedCode(input, zone) {
  const value = codeText(input);
  const prefix = /^4[ -]*([NS])/.exec(value);
  if (prefix && `4${prefix[1]}` !== zone) {
    return { error: `선택한 위치의 번호는 ${zone}으로 시작해야 합니다.` };
  }
  const suffix = prefix ? value.slice(prefix[0].length) : value;
  if (!codeKey(suffix)) return { error: `${zone} 뒤의 좌석 번호를 입력하세요.` };
  const code = zone + suffix;
  return code.length > ui.register.maxLength ? { error: "좌석 번호를 48자 이내로 입력하세요." } : { code };
}

function validSeat(seat) {
  if (!seat || typeof seat.id !== "string" || typeof seat.code !== "string" || !["4N", "4S"].includes(seat.zone)) return false;
  if (seat.areaId !== undefined) return legacyAreas.get(seat.areaId)?.zone === seat.zone;
  return Number.isFinite(seat.x) && Number.isFinite(seat.y);
}

function allSeatSpots(customSpots = state.customSpots) {
  return [...seatSpots, ...customSpots];
}

function claimedSpotId(seat, points) {
  if (seat.areaId) return null;
  // Older registrations stored the actual click without an identifier for the chair.
  return seat.spotId ?? nearestSeatSpot(points, seat, 21)?.id;
}

function readSeats() {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) return [];
  const seats = JSON.parse(raw);
  if (!Array.isArray(seats) || !seats.every(validSeat)) {
    throw new Error("Invalid saved seat data");
  }
  return seats.sort((a, b) => codeOrder.compare(a.code, b.code));
}

function readCustomSpots() {
  const raw = localStorage.getItem(spotStorageKey);
  if (raw === null) return [];
  const spots = JSON.parse(raw);
  if (!Array.isArray(spots) || spots.some(spot => !spot || typeof spot.id !== "string" ||
      !Number.isFinite(spot.x) || !Number.isFinite(spot.y) ||
      !["4N", "4S"].includes(spot.zone) || floorPlan.floorZone(spot) !== spot.zone)) {
    throw new Error("Invalid saved seat locations");
  }
  return spots;
}

function refreshSeatData() {
  try {
    state.seats = readSeats();
    state.customSpots = readCustomSpots();
    showMessage(ui.storageMessage, "");
  } catch {
    showMessage(ui.storageMessage, "좌석 정보를 읽을 수 없습니다. 브라우저의 저장 공간을 확인하세요.");
  }
}

function updateSeatData(key, update) {
  const commit = () => {
    const seats = readSeats();
    const customSpots = readCustomSpots();
    const result = update(seats, customSpots);
    if (result.error) return result;
    const records = key === storageKey ? result.seats.sort((a, b) => codeOrder.compare(a.code, b.code)) : result.customSpots;
    localStorage.setItem(key, JSON.stringify(records));
    state.seats = key === storageKey ? records : seats;
    state.customSpots = key === spotStorageKey ? records : customSpots;
    showMessage(ui.storageMessage, "");
    return result;
  };
  return navigator.locks ? navigator.locks.request(storageKey, commit) : commit();
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function showMessage(node, message, kind = "") {
  node.hidden = !message;
  node.textContent = message;
  node.dataset.kind = kind;
}

function seatList(seats, onSelect, activeId) {
  const list = element("ul", "seat-list");
  for (const seat of seats) {
    const item = element("li");
    const button = element("button", "seat-row");
    button.type = "button";
    if (seat.id === activeId) button.setAttribute("aria-current", "true");
    const tag = element("span", "zone-tag", seat.zone);
    tag.dataset.zone = seat.zone;
    tag.setAttribute("aria-hidden", "true");
    const detail = element("span");
    detail.append(element("strong", "", seat.code));
    if (seat.areaId) detail.append(element("small", "", "좌석 점 지정 필요"));
    button.append(tag, detail);
    button.addEventListener("click", () => onSelect(seat));
    item.append(button);
    list.append(item);
  }
  return list;
}

function findMatches(query) {
  const exact = state.seats.find(seat => codeKey(seat.code) === query);
  return exact ? [exact] : state.seats.filter(seat => codeKey(seat.code).includes(query));
}

function renderFind() {
  ui.clearSearch.hidden = !ui.search.value;
  if (state.mode !== "find") {
    ui.findPanel.hidden = true;
    return;
  }
  const seat = state.seats.find(entry => entry.id === state.selectedId);
  ui.mapPanel.hidden = !seat;
  ui.findPanel.hidden = !seat && !state.query && ui.searchMessage.hidden;
  if (seat) {
    const area = legacyAreas.get(seat.areaId);
    const banner = element("div", "result-found");
    banner.append(element("span", "", "4층"), element("strong", "", seat.code));
    ui.result.replaceChildren(banner);
    if (area) ui.result.append(element("p", "result-landmark", `${area.label} · ${area.landmark}`));
    return;
  }

  if (state.query) {
    const matches = findMatches(state.query);
    if (matches.length) {
      ui.result.replaceChildren(element("p", "list-summary", `검색 결과 ${matches.length}석`), seatList(matches, locateSeat));
    } else {
      ui.result.replaceChildren(element("p", "empty-copy", "일치하는 좌석이 없습니다."));
    }
  } else {
    ui.result.replaceChildren();
  }
}

function renderRegister() {
  const { draft, placement, confirming } = state;
  const awaitingSpot = Boolean(draft?.areaId);
  document.body.classList.toggle("is-point-entry", state.mode === "register" && !confirming);
  document.body.classList.toggle("is-placing-spot", Boolean(placement));
  ui.registerTitle.textContent = placement ? "좌석 점 추가" : draft ? (draft.id ? "좌석 수정" : "번호 입력") : "좌석 선택";
  ui.startSpot.hidden = Boolean(placement || draft);
  ui.spotActions.hidden = !placement;
  ui.saveSpot.disabled = state.busy || !placement?.point;
  ui.pickHint.hidden = confirming || (Boolean(draft) && !awaitingSpot);
  if (placement) {
    ui.pickHintText.textContent = placement.point ? "선택한 위치를 확인한 뒤 추가하세요." : "도면에서 실제 좌석이 있는 위치를 선택하세요.";
  } else {
    ui.pickHintText.textContent = awaitingSpot ? "이 번호를 지정할 좌석 점을 선택하세요." : "도면에 표시된 좌석 점을 선택하세요.";
  }
  ui.registerForm.hidden = !draft || confirming;
  ui.confirm.hidden = !confirming;
  if (!draft) return;
  ui.draftArea.hidden = awaitingSpot;
  ui.registerHelp.hidden = awaitingSpot;
  ui.draftZone.textContent = draft.zone;
  ui.draftZone.dataset.zone = draft.zone;
  ui.registerPrefix.textContent = draft.zone;
  ui.draftLocation.textContent = draft.zone === "4N" ? "북쪽 좌석" : "남쪽 좌석";
  ui.save.textContent = draft.id ? "저장하기" : "등록하기";
  ui.save.disabled = state.busy || awaitingSpot;
  ui.showDelete.hidden = !draft.id && !removableSpot(draft);
  ui.showDelete.textContent = draft.id ? "등록 번호 삭제" : "추가한 좌석 점 삭제";
}

function renderRegistered() {
  ui.count.textContent = `${state.seats.length}석`;
  ui.registeredList.replaceChildren(state.seats.length ? seatList(state.seats, editSeat, state.draft?.id) :
    element("p", "empty-copy", "등록된 좌석이 없습니다."));
}

function renderPins() {
  const points = allSeatSpots();
  const selected = state.seats.find(seat => seat.id === state.selectedId);
  const searching = state.mode === "find";
  const area = legacyAreas.get(searching ? selected?.areaId : state.draft?.areaId);
  ui.landmarkLegend.hidden = !area;
  mapView.setLandmarkArea(area);
  const visibleSeats = searching ? (selected ? [selected] : []) : state.seats;
  const pointSeats = visibleSeats.filter(seat => !seat.areaId);
  const pointDraft = state.draft?.areaId ? null : state.draft;
  let targets = [];
  if (!searching && !state.confirming) {
    const occupied = new Set(pointSeats.filter(seat => seat.id !== pointDraft?.id).map(seat => claimedSpotId(seat, points)));
    targets = points.filter(spot => !occupied.has(spot.id));
  }
  mapView.setSeatLayout(points, targets);
  const preview = state.placement?.point;
  const markerDraft = preview ? { ...preview, label: `${preview.zone} 추가 위치` } : pointDraft;
  mapView.setMarkers(pointSeats, state.selectedId, markerDraft, id => {
    const seat = state.seats.find(item => item.id === id);
    if (!seat) return;
    if (state.mode === "find") locateSeat(seat);
    else editSeat(seat);
  });
}

function changeMode(mode) {
  if (state.busy || state.mode === mode) return;
  const registering = mode === "register";
  state.mode = mode;
  state.draft = null;
  state.placement = null;
  state.confirming = false;
  state.selectedId = null;
  state.query = "";
  document.body.dataset.mode = mode;
  const actionLabel = registering ? "자리 찾기" : "좌석 등록";
  ui.mode.setAttribute("aria-label", actionLabel);
  ui.mode.title = actionLabel;
  ui.modeLabel.hidden = !registering;
  ui.mode.querySelector(".icon").className = `icon ${registering ? "icon-search" : "icon-menu"}`;
  ui.searchForm.hidden = registering;
  ui.registerPageTitle.hidden = !registering;
  ui.registerPanel.hidden = !registering;
  ui.registeredPanel.hidden = !registering;
  ui.mapPanel.hidden = !registering;
  ui.mapHeader.hidden = !registering;
  ui.mapFooter.hidden = !registering;
  ui.search.value = "";
  showMessage(ui.searchMessage, "");
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  ui.search.removeAttribute("aria-invalid");
  renderFind();
  renderRegister();
  renderRegistered();
  renderPins();
  if (registering) mapView.fit();
  (registering ? ui.canvas : ui.search).focus({ preventScroll: true });
}

function focusArea(area) {
  const { x, y, width, height } = area.bounds;
  mapView.focusBounds({ x: x - 220, y: y - 160, width: width + 440, height: height + 320 });
}

function locateSeat(seat, fillInput = true) {
  const shouldFit = state.selectedId !== seat.id || ui.mapPanel.hidden;
  state.selectedId = seat.id;
  if (fillInput) ui.search.value = seat.code;
  showMessage(ui.searchMessage, "");
  ui.search.removeAttribute("aria-invalid");
  renderFind();
  renderPins();
  if (shouldFit) mapView.fit();
}

function focusRegister(pointerType) {
  if (pointerType === "touch" || (pointerType === "list" && smallScreen.matches)) {
    ui.register.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "instant" : "smooth" });
    return;
  }
  ui.register.focus({ preventScroll: true });
  const end = ui.register.value.length;
  ui.register.setSelectionRange(end, end);
}

function selectDraft(location, value, pointerType) {
  state.draft = location;
  state.confirming = false;
  state.selectedId = null;
  ui.register.value = value;
  ui.register.removeAttribute("aria-invalid");
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderRegistered();
  renderPins();
  focusRegister(pointerType);
}

function pickSeatLocation(point, pointerType) {
  if (state.mode !== "register" || state.busy || state.confirming) return;
  if (state.placement) {
    previewSpot(point, pointerType);
    return;
  }
  const spot = mapView.seatTargetAt(point);
  if (!spot) return;
  const previous = state.draft;
  const { id: spotId, x, y, zone } = spot;
  const currentCode = ui.register.value;
  const value = !previous ? "" : previous.zone === zone ? currentCode : withoutZone(currentCode);
  selectDraft({ id: previous?.id ?? null, spotId, x, y, zone }, value, pointerType);
}

function editSeat(seat) {
  if (state.busy || state.confirming || state.placement) return;
  const area = legacyAreas.get(seat.areaId);
  if (area) focusArea(area);
  else mapView.focus(seat);
  selectDraft({ ...seat }, seat.code.slice(2), "list");
}

function closeDraft(message = "") {
  state.draft = null;
  state.confirming = false;
  ui.register.value = "";
  ui.register.removeAttribute("aria-invalid");
  showMessage(ui.registerMessage, message, message ? "success" : "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderRegistered();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
}

function setBusy(value) {
  state.busy = value;
  ui.save.disabled = value || Boolean(state.draft?.areaId);
  ui.deleteSeat.disabled = value;
  ui.cancelEdit.disabled = value;
  ui.cancelDelete.disabled = value;
  ui.startSpot.disabled = value;
  ui.saveSpot.disabled = value || !state.placement?.point;
  ui.cancelSpot.disabled = value;
}

function removableSpot(draft) {
  if (!draft || draft.id) return null;
  return state.customSpots.find(spot => spot.id === draft.spotId);
}

function spotAlreadyMarked(point, seats, points) {
  const radius = 14;
  return Boolean(nearestSeatSpot(points, point, radius)) ||
    seats.some(seat => !seat.areaId && Math.hypot(seat.x - point.x, seat.y - point.y) <= radius);
}

function previewSpot(point, pointerType) {
  const position = { x: Math.round(point.x), y: Math.round(point.y) };
  const zone = floorPlan.floorZone(position);
  let message = "";
  if (!zone) message = "도면 안에서 좌석 위치를 선택하세요.";
  else if (spotAlreadyMarked(position, state.seats, allSeatSpots())) message = "이미 좌석 점이 표시된 위치입니다.";

  state.placement.point = message ? null : { ...position, zone };
  showMessage(ui.spotMessage, message, message ? "error" : "");
  renderRegister();
  renderPins();
  if (!message && pointerType === "keyboard") ui.saveSpot.focus({ preventScroll: true });
}

function finishPlacement(message = "") {
  state.placement = null;
  showMessage(ui.spotMessage, message);
  renderRegister();
  renderRegistered();
  renderPins();
  if (!state.busy) ui.startSpot.focus({ preventScroll: true });
}

ui.startSpot.addEventListener("click", () => {
  if (state.mode !== "register" || state.draft || state.busy) return;
  state.placement = { point: null };
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  ui.canvas.focus({ preventScroll: true });
});
ui.cancelSpot.addEventListener("click", () => finishPlacement());
ui.saveSpot.addEventListener("click", async () => {
  const point = state.placement?.point;
  if (!point || state.busy) return;
  setBusy(true);
  try {
    const { error } = await updateSeatData(spotStorageKey, (seats, customSpots) => {
      if (spotAlreadyMarked(point, seats, allSeatSpots(customSpots))) return { error: "이미 좌석 점이 표시된 위치입니다." };
      return { customSpots: [...customSpots, { id: `manual-${crypto.randomUUID()}`, ...point }] };
    });
    if (error) showMessage(ui.spotMessage, error, "error");
    else finishPlacement("좌석 점을 추가했습니다. 점을 눌러 번호를 등록할 수 있습니다.");
  } catch {
    showMessage(ui.spotMessage, "좌석 점을 저장할 수 없습니다. 브라우저의 저장 공간을 확인하세요.", "error");
  } finally {
    setBusy(false);
    if (!state.placement) ui.startSpot.focus({ preventScroll: true });
  }
});

ui.mode.addEventListener("click", () => changeMode(state.mode === "find" ? "register" : "find"));
ui.search.addEventListener("input", event => {
  ui.search.removeAttribute("aria-invalid");
  showMessage(ui.searchMessage, "");
  const query = codeKey(ui.search.value);
  const exact = query && !event.isComposing && state.seats.find(seat => codeKey(seat.code) === query);
  if (exact) {
    state.query = query;
    locateSeat(exact, false);
  } else {
    state.query = "";
    state.selectedId = null;
    renderFind();
    renderPins();
  }
});
ui.searchForm.addEventListener("submit", event => {
  event.preventDefault();
  state.query = codeKey(ui.search.value);
  if (!state.query) {
    ui.search.setAttribute("aria-invalid", "true");
    showMessage(ui.searchMessage, "좌석 번호를 입력하세요.", "error");
    ui.search.focus();
  } else {
    const matches = findMatches(state.query);
    if (matches.length === 1) {
      locateSeat(matches[0]);
      return;
    }
    ui.search.removeAttribute("aria-invalid");
    showMessage(ui.searchMessage, "");
  }
  state.selectedId = null;
  renderFind();
  renderPins();
});

ui.clearSearch.addEventListener("click", () => {
  ui.search.value = "";
  state.query = "";
  state.selectedId = null;
  ui.search.removeAttribute("aria-invalid");
  showMessage(ui.searchMessage, "");
  renderFind();
  renderPins();
  ui.search.focus();
});

ui.register.addEventListener("input", () => {
  ui.register.removeAttribute("aria-invalid");
  showMessage(ui.registerMessage, "");
});
ui.cancelEdit.addEventListener("click", () => closeDraft());

ui.registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  const draft = state.draft;
  if (!draft || draft.areaId || state.busy || state.confirming) return;
  const { code, error } = checkedCode(ui.register.value, draft.zone);
  if (error) {
    ui.register.setAttribute("aria-invalid", "true");
    showMessage(ui.registerMessage, error, "error");
    ui.register.focus();
    return;
  }
  setBusy(true);
  try {
    const key = codeKey(code);
    const { error: writeError } = await updateSeatData(storageKey, (seats, customSpots) => {
      const index = seats.findIndex(seat => seat.id === draft.id);
      if (draft.id && index === -1) return { error: "이미 삭제된 좌석입니다. 새 위치를 선택해 등록하세요." };
      if (seats.some(seat => seat.id !== draft.id && codeKey(seat.code) === key)) {
        return { error: "이미 등록된 좌석 번호입니다." };
      }
      const { x, y, zone, spotId } = draft;
      const points = allSeatSpots(customSpots);
      if (spotId && !points.some(spot => spot.id === spotId)) {
        return { error: "이 좌석 점이 삭제되었습니다. 다른 좌석 점을 선택하세요." };
      }
      if (spotId && seats.some(seat => seat.id !== draft.id && claimedSpotId(seat, points) === spotId)) {
        return { error: "이 좌석 점은 이미 등록되어 있습니다. 다른 좌석 점을 선택하세요." };
      }
      const seat = { id: draft.id ?? crypto.randomUUID(), code, zone, x, y, spotId };
      if (index === -1) seats.push(seat);
      else seats[index] = seat;
      return { seats };
    });
    if (writeError) {
      ui.register.setAttribute("aria-invalid", "true");
      showMessage(ui.registerMessage, writeError, "error");
      ui.register.focus();
    } else {
      closeDraft(`${code} 좌석을 ${draft.id ? "수정" : "등록"}했습니다.`);
    }
  } catch {
    showMessage(ui.registerMessage, "좌석을 저장할 수 없습니다. 브라우저의 저장 공간을 확인하세요.", "error");
  } finally {
    setBusy(false);
  }
});

ui.showDelete.addEventListener("click", () => {
  const seat = state.seats.find(item => item.id === state.draft?.id);
  if (state.busy || (!seat && !removableSpot(state.draft))) return;
  state.confirming = true;
  ui.deleteQuestion.textContent = seat ? `${seat.code} 등록 번호를 삭제할까요?` : "추가한 좌석 점을 삭제할까요?";
  showMessage(ui.registerMessage, "");
  renderRegister();
  renderPins();
  ui.cancelDelete.focus();
});
ui.cancelDelete.addEventListener("click", () => {
  state.confirming = false;
  renderRegister();
  renderPins();
  ui.showDelete.focus();
});
ui.deleteSeat.addEventListener("click", async () => {
  const id = state.draft?.id;
  const spot = removableSpot(state.draft);
  if ((!id && !spot) || state.busy || !state.confirming) return;
  setBusy(true);
  try {
    const result = id ? await updateSeatData(storageKey, seats => ({ seats: seats.filter(seat => seat.id !== id) })) :
      await updateSeatData(spotStorageKey, (seats, customSpots) => {
        const points = allSeatSpots(customSpots);
        if (seats.some(seat => claimedSpotId(seat, points) === spot.id)) {
          return { error: "이 점에 등록된 좌석 번호가 있습니다. 등록 번호를 먼저 삭제하세요." };
        }
        return { customSpots: customSpots.filter(point => point.id !== spot.id) };
      });
    if (result.error) showMessage(ui.registerMessage, result.error, "error");
    else closeDraft(id ? "등록 번호를 삭제했습니다." : "추가한 좌석 점을 삭제했습니다.");
  } catch {
    showMessage(ui.registerMessage, "삭제할 수 없습니다. 브라우저의 저장 공간을 확인하세요.", "error");
  } finally {
    setBusy(false);
  }
});

ui.zoomIn.addEventListener("click", () => mapView.zoomAt(1.4));
ui.zoomOut.addEventListener("click", () => mapView.zoomAt(1 / 1.4));
ui.reset.addEventListener("click", () => mapView.fit());

if (window.matchMedia("(pointer: coarse)").matches) {
  byId("map-help").textContent = "손가락으로 이동 · 두 손가락으로 확대";
}

window.addEventListener("storage", event => {
  if (event.key !== storageKey && event.key !== spotStorageKey && event.key !== null) return;
  refreshSeatData();
  renderFind();
  renderRegistered();
  renderPins();
});

refreshSeatData();
renderFind();
renderRegistered();
renderPins();
