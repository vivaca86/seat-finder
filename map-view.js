class MapView {
  constructor(stage, markerLayer, { pick, photoStatus, zoomChange }) {
    this.canvas = stage.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.areaLabel = stage.querySelector(".map-area-label");
    this.markerLayer = markerLayer;
    this.markers = new Map();
    this.seatTargets = [];
    this.pick = pick;
    this.photoStatus = photoStatus;
    this.zoomChange = zoomChange;
    this.pointers = new Map();
    this.layer = "plan";
    this.photo = new Image();
    this.photoState = "idle";
    this.photo.onload = () => this.setPhotoState("ready");
    this.photo.onerror = () => this.setPhotoState("error");
    this.minZoom = 1;
    this.maxZoom = 12;
    this.fit();
    new ResizeObserver(() => this.requestDraw()).observe(this.canvas);
    this.bindControls();
  }

  get width() { return this.canvas.clientWidth; }
  get height() { return this.canvas.clientHeight; }

  scaleFor(bounds, padding) {
    return Math.max(0.01, Math.min((this.width - padding) / bounds.width, (this.height - padding) / bounds.height));
  }

  get fitScale() {
    return this.scaleFor(floorPlan.frame, this.width < 500 ? 24 : 44);
  }

  get scale() { return this.fitScale * this.zoom; }

  get seatTargetRadius() { return Math.max(3.2, Math.min(8, this.scale * 13)); }

  seatTargetAt(point) {
    if (this.layer === "photo" && this.photoState === "loading") return null;
    return nearestSeatSpot(this.seatTargets, point, (this.seatTargetRadius + 1) / this.scale);
  }

  setSeatTargets(spots) {
    this.seatTargets = spots;
    if (!spots.length) this.canvas.classList.remove("is-spot-hovered");
    this.requestDraw();
  }

  moveTo(point, zoom) {
    const { x, y, width, height } = floorPlan.frame;
    this.center = {
      x: Math.max(x, Math.min(x + width, point.x)),
      y: Math.max(y, Math.min(y + height, point.y))
    };
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    this.zoomChange(this.zoom, this.minZoom, this.maxZoom);
    this.requestDraw();
  }

  fit() {
    const { x, y, width, height } = floorPlan.frame;
    this.moveTo({ x: x + width / 2, y: y + height / 2 }, this.minZoom);
  }

  focus(point) {
    this.moveTo(point, Math.max(this.zoom, this.width < 540 ? 4.1 : 3.2));
  }

  focusBounds(bounds) {
    const padding = this.width < 500 ? 34 : 82;
    this.moveTo({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, this.scaleFor(bounds, padding) / this.fitScale);
  }

  setLandmarkArea(area) {
    this.landmarkArea = area;
    this.areaLabel.textContent = area?.label ?? "";
    this.requestDraw();
  }

  toScreen({ x, y }) {
    return { x: this.width / 2 + (x - this.center.x) * this.scale, y: this.height / 2 + (y - this.center.y) * this.scale };
  }

  toFloor({ x, y }) {
    return { x: this.center.x + (x - this.width / 2) / this.scale, y: this.center.y + (y - this.height / 2) / this.scale };
  }

  screenPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  pan(dx, dy) {
    this.moveTo({ x: this.center.x - dx / this.scale, y: this.center.y - dy / this.scale }, this.zoom);
  }

  zoomAt(factor, anchor = { x: this.width / 2, y: this.height / 2 }, destination = anchor) {
    const target = this.toFloor(anchor);
    const zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const scale = this.fitScale * zoom;
    this.moveTo({
      x: target.x - (destination.x - this.width / 2) / scale,
      y: target.y - (destination.y - this.height / 2) / scale
    }, zoom);
  }

  bindControls() {
    this.canvas.addEventListener("wheel", event => {
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      this.zoomAt(Math.exp(-pixels * 0.0016), this.screenPoint(event));
    }, { passive: false });

    this.canvas.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      const point = this.screenPoint(event);
      if (this.pointers.size === 0) {
        this.downPoint = point;
        this.moved = false;
      } else {
        this.moved = true;
      }
      this.pointers.set(event.pointerId, point);
      this.canvas.setPointerCapture(event.pointerId);
    });

    this.canvas.addEventListener("pointermove", event => {
      const previous = this.pointers.get(event.pointerId);
      const next = this.screenPoint(event);
      if (!previous) {
        if (event.pointerType === "mouse") this.canvas.classList.toggle("is-spot-hovered", Boolean(this.seatTargetAt(this.toFloor(next))));
        return;
      }
      this.pointers.set(event.pointerId, next);
      const second = Array.from(this.pointers.entries()).find(([id]) => id !== event.pointerId)?.[1];
      if (second) {
        const oldMid = { x: (previous.x + second.x) / 2, y: (previous.y + second.y) / 2 };
        const newMid = { x: (next.x + second.x) / 2, y: (next.y + second.y) / 2 };
        const before = Math.hypot(previous.x - second.x, previous.y - second.y);
        const after = Math.hypot(next.x - second.x, next.y - second.y);
        this.zoomAt(after / Math.max(1, before), oldMid, newMid);
      } else if (this.moved) {
        this.pan(next.x - previous.x, next.y - previous.y);
      } else if (Math.hypot(next.x - this.downPoint.x, next.y - this.downPoint.y) > 5) {
        this.moved = true;
        this.pan(next.x - this.downPoint.x, next.y - this.downPoint.y);
      }
      this.canvas.classList.toggle("is-panning", this.moved);
    });
    this.canvas.addEventListener("pointerleave", () => this.canvas.classList.remove("is-spot-hovered"));

    const finishPointer = event => {
      if (!this.pointers.delete(event.pointerId)) return;
      if (this.pointers.size > 0) return;
      this.canvas.classList.remove("is-panning");
      if (event.type === "pointerup" && !this.moved) this.pick(this.toFloor(this.screenPoint(event)), event.pointerType);
    };
    for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
      this.canvas.addEventListener(eventName, finishPointer);
    }

    this.canvas.addEventListener("keydown", event => {
      const step = event.shiftKey ? 8 : 64;
      switch (event.key) {
        case "ArrowUp": this.pan(0, step); break;
        case "ArrowDown": this.pan(0, -step); break;
        case "ArrowLeft": this.pan(step, 0); break;
        case "ArrowRight": this.pan(-step, 0); break;
        case "+": case "=": this.zoomAt(1.35); break;
        case "-": this.zoomAt(1 / 1.35); break;
        case "0": this.fit(); break;
        case "Enter": this.pick(this.center, "keyboard"); break;
        default: return;
      }
      event.preventDefault();
    });
  }

  setPhotoState(state) {
    this.photoState = state;
    this.photoStatus(this.layer === "photo" ? state : "idle");
    this.requestDraw();
  }

  setLayer(layer) {
    this.layer = layer;
    if (layer === "photo" && ["idle", "error"].includes(this.photoState)) {
      this.setPhotoState("loading");
      this.photo.src = "assets/floor-4-clean.png";
    } else {
      this.setPhotoState(this.photoState);
    }
  }

  setMarkers(seats, activeId, draft, select) {
    const points = seats.filter(seat => seat.id !== draft?.id).map(seat => ({ ...seat, active: seat.id === activeId }));
    if (draft) points.push({ ...draft, id: "draft", draft: true, code: `${draft.zone} 위치 선택` });
    const remaining = new Set(this.markers.keys());

    for (const point of points) {
      remaining.delete(point.id);
      let marker = this.markers.get(point.id);
      if (!marker) {
        const node = document.createElement(point.draft ? "span" : "button");
        if (point.draft) {
          node.setAttribute("aria-hidden", "true");
        } else {
          node.type = "button";
          node.addEventListener("click", () => select(point.id));
        }
        const label = document.createElement("span");
        label.className = "marker-label";
        label.setAttribute("aria-hidden", "true");
        node.append(label);
        this.markerLayer.append(node);
        marker = { node, label };
        this.markers.set(point.id, marker);
      }
      marker.point = point;
      marker.node.className = `map-marker${point.active ? " is-active" : ""}${point.draft ? " is-draft" : ""}`;
      if (!point.draft) {
        marker.node.setAttribute("aria-label", `${point.code} 좌석`);
        marker.node.title = point.code;
      }
      marker.label.textContent = point.code;
      marker.label.hidden = !(point.active || point.draft);
    }

    for (const id of remaining) {
      this.markers.get(id).node.remove();
      this.markers.delete(id);
    }
    this.requestDraw();
  }

  drawPhoto() {
    const { x, y, width, height } = floorPlan.frame;
    const sx = this.photo.naturalWidth / floorPlan.photoSize.width;
    const sy = this.photo.naturalHeight / floorPlan.photoSize.height;
    this.ctx.drawImage(this.photo, x * sx, y * sy, width * sx, height * sy, x, y, width, height);
  }

  drawSeatTargets() {
    if (!this.seatTargets.length || (this.layer === "photo" && this.photoState === "loading")) return;
    const { ctx, scale } = this;
    const radius = this.seatTargetRadius / scale;
    ctx.save();
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#126358";
    ctx.lineWidth = 1.6 / scale;
    for (const spot of this.seatTargets) {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  position(node, point, forceHidden = false) {
    const { x, y } = this.toScreen(point);
    node.hidden = forceHidden || x < 0 || y < 0 || x > this.width || y > this.height;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.classList.toggle("label-below", y < 52);
  }

  requestDraw() {
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      this.draw();
    });
  }

  draw() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.width;
    const height = this.height;
    if (!width || !height) return;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    const { ctx, scale } = this;
    const showingPhoto = this.layer === "photo" && this.photoState === "ready";
    ctx.resetTransform();
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.save();
    ctx.setTransform(scale * ratio, 0, 0, scale * ratio,
      (width / 2 - this.center.x * scale) * ratio, (height / 2 - this.center.y * scale) * ratio);
    if (showingPhoto) this.drawPhoto();
    else if (this.photoState !== "loading" || this.layer === "plan") floorPlan.draw(ctx, seatSpots);
    if (this.landmarkArea) floorPlan.drawLandmarkArea(ctx, this.landmarkArea);
    this.drawSeatTargets();
    ctx.restore();
    this.areaLabel.hidden = !this.landmarkArea;
    if (this.landmarkArea) {
      const { x, y, width } = this.landmarkArea.bounds;
      this.position(this.areaLabel, { x: x + width / 2, y });
    }
    for (const { node, point } of this.markers.values()) this.position(node, point);
  }
}
