const tracedFloorFrame = { x: 0, y: 0, width: 1240, height: 1240 };

function tracedFloorEntry(number, { outline, openings, vectors, seats, cutAt }) {
  const zones = [`${number}N`, `${number}S`];
  const dividerY = tracedFloorFrame.height / 2;
  const side = y => zones[y < dividerY ? 0 : 1];
  const floorZone = point => pointInPolygon(outline, point) ? side(point.y) : null;
  const spots = seats.map(([x, y]) => ({ id: `${x}:${y}`, x, y, zone: side(y) }));
  const perimeter = new Path2D(`M${outline.join(" ")} Z`);
  const openSpace = new Path2D(openings);
  let linework;

  function draw(ctx, mappedSeats) {
    linework ??= new Path2D(vectors.join(""));
    ctx.fillStyle = "#fff";
    ctx.fill(perimeter);
    ctx.fillStyle = "#e8efee";
    ctx.fill(openSpace);
    ctx.fillStyle = "#7f938e";
    ctx.fill(linework, "evenodd");

    ctx.beginPath();
    for (const { x, y } of mappedSeats) ctx.roundRect(x - 6, y - 5, 12, 10, 2);
    ctx.fillStyle = "#f5f9f7";
    ctx.strokeStyle = "#819790";
    ctx.lineWidth = 1.7;
    ctx.fill();
    ctx.stroke();

    if (cutAt !== undefined) {
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#91a5a0";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(outline[0][0], cutAt);
      ctx.lineTo(outline.at(-2)[0], cutAt);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  const plan = {
    frame: tracedFloorFrame, horizontalScale: 1, draw, floorZone,
    coverageNote: cutAt === undefined ? "" : "하단 일부 미확인"
  };
  return [number, { plan, spots, zones }];
}
