const layoutUI = Object.fromEntries([
  "toggle", "toolbar", "add-tools", "kind", "add", "selection", "selection-label", "move",
  "edit-size", "remove", "step", "step-label", "apply", "cancel", "properties", "width", "height",
  "angle", "shape", "shape-field", "label", "label-field", "save-size", "cancel-size", "message"
].map(key => [key, document.getElementById(`layout-${key}`)]));

function activeFloorParts(layout = state) {
  return layout.objects ?? floors.get(state.floor).plan.objects;
}

function resetLayoutEditor() {
  state.layoutEdit = { selected: null, action: null, point: null, properties: false };
  showMessage(layoutUI.message, "");
}

function layoutSelection(ref = state.layoutEdit?.selected, layout = state) {
  if (!ref) return null;
  if (ref.kind !== "seat") {
    const object = activeFloorParts(layout).find(part => part.id === ref.id);
    return object ? { object } : null;
  }
  const seats = resolveSpotRemoval(ref, layout);
  if (!seats) return null;
  return { object: mapView.plan.seatPart(seats.spot ?? seats.seats[0]), seats };
}

function selectionName(selection) {
  if (!selection) return "";
  const label = selection.seats?.seats.map(seat => seat.code).join(", ") || selection.object.label;
  const kind = floorKinds[selection.object.kind].label;
  return label ? `${kind} · ${label}` : kind;
}

function layoutPainting() {
  const edit = state.layoutEdit;
  const selection = layoutSelection()?.object;
  if (!edit?.point) return { selection };
  const { x, y } = mapView.plan.toBoard(edit.point);
  if (edit.action === "move") return { selection, preview: selection && { ...selection, x, y } };
  const kind = edit.adding;
  return { selection, preview: floorPart(kind, x, y, ...floorKinds[kind].size) };
}

function renderLayoutEditor() {
  const edit = state.layoutEdit;
  const selection = layoutSelection();
  const action = edit?.action;
  const available = state.mode === "register" && !state.draft && !state.spotEdit;
  document.body.classList.toggle("is-layout-editing", Boolean(edit));
  document.body.classList.toggle("is-placing-part", action === "move" || action === "add");
  layoutUI.toggle.hidden = !available;
  layoutUI.toggle.disabled = state.busy;
  layoutUI.toggle.textContent = edit ? "편집 완료" : "도면 편집";
  layoutUI.toggle.setAttribute("aria-expanded", String(Boolean(edit)));
  layoutUI.toolbar.hidden = !edit;
  if (!edit) return;

  const properties = Boolean(selection && edit.properties);
  layoutUI["add-tools"].hidden = Boolean(action || properties);
  layoutUI.selection.hidden = !selection || Boolean(action);
  layoutUI["selection-label"].textContent = selectionName(selection);
  layoutUI["edit-size"].hidden = Boolean(selection?.seats);
  layoutUI["edit-size"].setAttribute("aria-expanded", String(properties));
  layoutUI.properties.hidden = !properties;
  layoutUI.step.hidden = !action;
  const deleting = action === "remove";
  const moving = action === "move";
  layoutUI["step-label"].textContent = deleting ? `${selectionName(selection)} 삭제` :
    moving ? "이동 위치 선택" : action ? `${floorKinds[edit.adding].label} 놓을 위치 선택` : "";
  layoutUI.apply.textContent = deleting ? "삭제 확인" : moving ? "이 위치로 이동" : "이 위치에 추가";
  layoutUI.apply.classList.toggle("button-primary", !deleting);
  layoutUI.apply.classList.toggle("button-danger", deleting);
  layoutUI.apply.disabled = state.busy || (deleting ? !selection : !edit.point);

  for (const key of ["kind", "add", "move", "edit-size", "remove", "cancel", "width", "height", "angle",
    "shape", "label", "save-size", "cancel-size"]) {
    layoutUI[key].disabled = state.busy;
  }
}

function presentLayoutChange(message = "", error = false) {
  showMessage(layoutUI.message, message, error ? "error" : "");
  renderRegister();
  renderPins();
}

function chooseLayoutRef(ref) {
  const edit = state.layoutEdit;
  edit.selected = ref;
  edit.properties = false;
  presentLayoutChange();
}

function seatDestinationAvailable(point, layout, selectedSeats) {
  const others = new Set(selectedSeats?.seats.map(seat => seat.id));
  return !spotAlreadyMarked(point, layout.seats.filter(seat => !others.has(seat.id)),
    allSeatSpots(layout).filter(spot => spot.id !== selectedSeats?.spot?.id));
}

function pickLayoutLocation(point, pointerType) {
  const edit = state.layoutEdit;
  if (edit.action === "remove" || edit.properties) return;
  if (edit.action) {
    const position = { x: Math.round(point.x), y: Math.round(point.y) };
    const selected = layoutSelection();
    const placingSeat = edit.action === "add" ? edit.adding === "seat" : Boolean(selected?.seats);
    let error = "";
    if (!mapView.plan.floorZone(position)) error = "도면 밖입니다.";
    else if (placingSeat && !seatDestinationAvailable(position, state, selected?.seats)) {
      error = "이미 좌석 점이 표시된 위치입니다.";
    }
    edit.point = error ? null : position;
    presentLayoutChange(error, Boolean(error));
    if (!error && pointerType === "keyboard") layoutUI.apply.focus({ preventScroll: true });
    return;
  }

  const spot = mapView.seatTargetAt(point);
  if (spot) {
    chooseLayoutRef({ id: spot.id, kind: "seat" });
    return;
  }
  const board = mapView.plan.toBoard(point);
  const padding = Math.min(5, boardSize * 3 / (mapView.plan.frame.height * mapView.scale));
  const object = layoutPartAt(activeFloorParts(), board, 0) ?? layoutPartAt(activeFloorParts(), board, padding);
  chooseLayoutRef(object ? { id: object.id, kind: object.kind } : null);
}

function pickRegisteredLayoutSeat(seat) {
  if (state.busy) return;
  const edit = state.layoutEdit;
  if (edit.action || edit.properties) {
    pickLayoutLocation(seat);
    return;
  }
  const points = allSeatSpots();
  const id = claimedSpotId(seat, points);
  const spot = points.find(item => item.id === id);
  chooseLayoutRef(spot ? { id, kind: "seat" } : { id: seat.id, kind: "seat", legacySeatId: seat.id });
}

function startLayoutAction(action) {
  if (state.busy) return;
  const edit = state.layoutEdit;
  const selected = layoutSelection();
  if (action !== "add" && !selected) return;
  Object.assign(edit, { action, point: null, adding: layoutUI.kind.value, properties: false });
  if (action === "add") edit.selected = null;
  const seatCodes = action === "remove" ? selected?.seats?.seats.map(seat => seat.code) : null;
  presentLayoutChange(seatCodes?.length ? `함께 삭제될 번호 ${seatCodes.join(", ")}` : "");
  (action === "remove" ? layoutUI.apply : ui.canvas).focus({ preventScroll: true });
}

function cancelLayoutAction() {
  if (state.busy) return;
  Object.assign(state.layoutEdit, { action: null, point: null, properties: false });
  presentLayoutChange();
  ui.canvas.focus({ preventScroll: true });
}

function openLayoutProperties() {
  const object = layoutSelection()?.object;
  if (!object || object.kind === "seat" || state.busy) return;
  layoutUI.width.value = object.width.toFixed(1);
  layoutUI.height.value = object.height.toFixed(1);
  layoutUI.angle.value = object.rotation.toFixed(1);
  const shapeOptions = {
    room: [["", "사각형"], ["oval", "타원"], ["south", "아래쪽 곡선"]],
    opening: [["", "사각형"], ["oval", "타원"], ["east", "오른쪽 곡선"], ["south", "아래쪽 곡선"]],
    table: [["", "사각형"], ["oval", "타원"], ["east", "오른쪽 곡선"], ["south", "아래쪽 곡선"]],
    stairs: [["", "직선"], ["spiral", "나선형"]]
  }[object.kind];
  layoutUI["shape-field"].hidden = !shapeOptions;
  layoutUI.shape.replaceChildren(...(shapeOptions ?? []).map(([value, label]) => new Option(label, value)));
  layoutUI.shape.value = object.shape ?? "";
  layoutUI["label-field"].hidden = !floorKinds[object.kind].canLabel && object.label === undefined;
  layoutUI.label.value = object.label ?? "";
  state.layoutEdit.properties = true;
  presentLayoutChange();
  layoutUI.width.focus({ preventScroll: true });
}

function placeLayoutSeat(layout, point, selectedSeats) {
  const zone = mapView.plan.floorZone(point);
  if (!zone) return { error: "도면 밖입니다." };
  if (!seatDestinationAvailable(point, layout, selectedSeats)) return { error: "이미 좌석 점이 표시된 위치입니다." };
  const id = selectedSeats?.spot?.id ?? `manual-${crypto.randomUUID()}`;
  const position = { id, ...point, zone };
  const customIndex = layout.customSpots.findIndex(spot => spot.id === id);
  if (customIndex >= 0) {
    layout.customSpots[customIndex] = position;
  } else {
    if (selectedSeats?.spot) layout.removedSpotIds.push(id);
    layout.customSpots.push(position);
  }
  if (selectedSeats) {
    const ids = new Set(selectedSeats.seats.map(seat => seat.id));
    layout.seats = layout.seats.map(seat => ids.has(seat.id) ? { ...seat, ...point, spotId: id } : seat);
  }
  return { selected: { id, kind: "seat" } };
}

function updateLayoutObjects(layout, edit, action, properties, before) {
  const selected = layoutSelection(edit.selected, layout);
  const point = edit.point;
  const boardPoint = point && mapView.plan.toBoard(point);
  if (action === "add") {
    if (edit.adding === "seat") return placeLayoutSeat(layout, point);
    const id = `manual-${crypto.randomUUID()}`;
    const kind = edit.adding;
    const object = floorPart(kind, boardPoint.x, boardPoint.y, ...floorKinds[kind].size, { id });
    layout.objects = [...activeFloorParts(layout), object];
    return { selected: { id, kind } };
  }
  if (!selected) return { error: "해당 요소가 이미 삭제되었습니다." };
  if (selected.seats) {
    if (action === "move") return placeLayoutSeat(layout, point, selected.seats);
    if (action !== "remove" || JSON.stringify(selected.seats.seats) !== JSON.stringify(before?.seats?.seats)) {
      return { error: "좌석 정보가 바뀌었습니다. 다시 확인하세요." };
    }
    applySpotRemoval(layout, selected.seats);
    return { selected: null };
  }
  const { id } = edit.selected;
  const objects = activeFloorParts(layout);
  if (action === "remove") {
    layout.objects = objects.filter(object => object.id !== id);
    return { selected: null };
  }
  const change = action === "move" ? boardPoint : properties;
  layout.objects = objects.map(object => object.id === id ? { ...object, ...change } : object);
  return { selected: edit.selected };
}

async function saveLayoutChange(action, properties) {
  const edit = state.layoutEdit;
  if (!edit || state.busy) return;
  if ((action === "move" || action === "add") && !edit.point) return;
  const before = layoutSelection();
  setBusy(true);
  let message;
  let failed = false;
  try {
    const result = await updateSeatData(layout => updateLayoutObjects(layout, edit, action, properties, before));
    if (result.error) {
      failed = true;
      message = result.error;
      refreshSeatData();
      if (!layoutSelection()) {
        Object.assign(edit, { selected: null, action: null, point: null, properties: false });
      }
    } else {
      Object.assign(edit, { selected: result.selected, action: null, point: null, properties: false });
      message = { add: "요소를 추가했습니다.", move: "위치를 저장했습니다.", remove: "요소를 삭제했습니다.", resize: "변경 내용을 저장했습니다." }[action];
    }
  } catch {
    failed = true;
    message = "변경 사항을 저장할 수 없습니다. 브라우저의 저장 공간을 확인하세요.";
  } finally {
    setBusy(false);
    presentLayoutChange(message, failed);
    renderRegistered();
    if (!failed) ui.canvas.focus({ preventScroll: true });
  }
}

function bindLayoutEditor() {
  layoutUI.kind.replaceChildren(...Object.entries(floorKinds).map(([kind, { label }]) => new Option(label, kind)));
  layoutUI.toggle.addEventListener("click", () => {
    if (state.busy || state.mode !== "register" || state.draft || state.spotEdit) return;
    const opening = !state.layoutEdit;
    if (opening) resetLayoutEditor();
    else state.layoutEdit = null;
    presentLayoutChange();
    mapView.fit();
    if (opening) ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.add.addEventListener("click", () => startLayoutAction("add"));
  layoutUI.move.addEventListener("click", () => startLayoutAction("move"));
  layoutUI.remove.addEventListener("click", () => startLayoutAction("remove"));
  layoutUI.apply.addEventListener("click", () => saveLayoutChange(state.layoutEdit?.action));
  layoutUI.cancel.addEventListener("click", cancelLayoutAction);
  layoutUI["cancel-size"].addEventListener("click", cancelLayoutAction);
  layoutUI["edit-size"].addEventListener("click", openLayoutProperties);
  layoutUI.properties.addEventListener("submit", event => {
    event.preventDefault();
    const properties = {
      width: layoutUI.width.valueAsNumber,
      height: layoutUI.height.valueAsNumber,
      rotation: layoutUI.angle.valueAsNumber
    };
    if (!layoutUI["shape-field"].hidden) properties.shape = layoutUI.shape.value;
    if (!layoutUI["label-field"].hidden) properties.label = layoutUI.label.value.trim();
    saveLayoutChange("resize", properties);
  });
}
