/* Paint worklets load from public/ to satisfy the renderer's script-src 'self' policy. */
const px = (value) => typeof value?.value === "number" ? value.value : parseFloat(String(value)) || 0;

function smoothCorner(radius, budget) {
  if (!radius) return { extent: 0, curves: [] };

  // A circular arc with tangent cubic transitions. Keep this in step with squircle-path.ts.
  const extent = Math.min(radius * 1.6, budget);
  const angle = Math.PI / 4 * (extent / radius - 1);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const chord = radius * (cos - sin);
  const tangent = radius * Math.tan(angle / 2);
  const tangentX = tangent * cos, tangentY = tangent * sin;
  const join = chord + tangentY;
  const edge = (extent - join - tangentX) / 3;
  const arc = (4 / 3) * radius * Math.tan((Math.PI / 2 - 2 * angle) / 4);

  return { extent, curves: [
    [-extent + 2 * edge, 0, -join - tangentX, 0, -join, tangentY],
    [-join + arc * cos, tangentY + arc * sin, -tangentY - arc * sin, join - arc * cos, -tangentY, join],
    [0, join + tangentX, 0, join + tangentX + edge, 0, extent],
  ] };
}

function corners(width, height, top, bottom) {
  // CSS shrinks both radii proportionally when a side cannot fit them. The same
  // proportions divide the space left for smoothing, including on one-sided strips.
  const scale = Math.min(1, height / (top + bottom), width / (2 * Math.max(top, bottom)));
  return [
    smoothCorner(top * scale, Math.min(width / 2, height * top / (top + bottom))),
    smoothCorner(bottom * scale, Math.min(width / 2, height * bottom / (top + bottom))),
  ];
}

function sweep(ctx, x, y, { extent, curves }, dx, dy) {
  ctx.lineTo(x - extent * dx, y - extent * dy);
  for (const [ax, ay, bx, by, cx, cy] of curves) {
    ctx.bezierCurveTo(
      x + ax * dx - ay * dy, y + ax * dy + ay * dx,
      x + bx * dx - by * dy, y + bx * dy + by * dx,
      x + cx * dx - cy * dy, y + cx * dy + cy * dx,
    );
  }
}

function outline(ctx, x, y, width, height, top, bottom) {
  ctx.moveTo(x + top.extent, y);
  sweep(ctx, x + width, y, top, 1, 0);
  sweep(ctx, x + width, y + height, bottom, 0, 1);
  sweep(ctx, x, y + height, bottom, -1, 0);
  sweep(ctx, x, y, top, 0, -1);
  ctx.closePath();
}

function clipOutsideCard(ctx, width, height, seat, radius, inset) {
  const tall = height + 2 * radius;
  const cardWidth = width + 2 * inset;
  const [top, bottom] = corners(cardWidth, tall, seat === "bottom" ? radius : 0, seat === "top" ? radius : 0);
  ctx.beginPath();
  ctx.rect(-inset - 1, -tall, cardWidth + 2, height + 2 * tall);
  outline(ctx, -inset, seat === "bottom" ? height - inset : inset - tall, cardWidth, tall, top, bottom);
  ctx.clip("evenodd");
}

/* The same colour at no alpha, so a fade toward it keeps its hue the whole way out (canvas blends
 * stops unpremultiplied, and a fade to `transparent` passes through grey). Null when the colour is
 * already clear or is not an rgb() this can read. */
function cleared(color) {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)%?)?\s*\)$/.exec(color);
  if (!m || (m[4] !== undefined && parseFloat(m[4]) === 0)) return null;
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, 0)`;
}

function traceOpenTop(ctx, width, height, top, bottom) {
  ctx.beginPath();
  ctx.moveTo(width, top.extent);
  sweep(ctx, width, height, bottom, 0, 1);
  sweep(ctx, 0, height, bottom, -1, 0);
  ctx.lineTo(0, top.extent);
}

registerPaint(
  "rl-squircle",
  class {
    static get inputProperties() {
      return ["--sq-fill", "--sq-light", "--sq-ring", "--sq-ring-w", "--sq-ring-open", "--sq-radius-top", "--sq-radius-bottom",
        "--sq-seat", "--sq-seat-radius", "--sq-seat-inset"];
    }

    paint(ctx, size, props) {
      const { width: w, height: h } = size;
      if (w <= 0 || h <= 0) return;
      const rTop = Math.max(0, px(props.get("--sq-radius-top")));
      const rBot = Math.max(0, px(props.get("--sq-radius-bottom")));
      const [top, bottom] = corners(w, h, rTop, rBot);
      const seat = String(props.get("--sq-seat")).trim();
      ctx.save();
      if (seat === "top" || seat === "bottom") {
        clipOutsideCard(ctx, w, h, seat, Math.max(0, px(props.get("--sq-seat-radius"))), Math.max(0, px(props.get("--sq-seat-inset"))));
      }
      ctx.beginPath();
      outline(ctx, 0, 0, w, h, top, bottom);

      const fill = String(props.get("--sq-fill")).trim();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }

      /* A control's lit top edge, on the same curve as its fill: a half-pixel line just inside the ring
       * that fades out as the corner turns down, where an inset box-shadow stopped dead at the corner.
       * Stroked before the ring and half a pixel wider, so the ring keeps the outermost edge. */
      const ringW = px(props.get("--sq-ring-w"));
      const light = String(props.get("--sq-light")).trim();
      const clear = cleared(light);
      if (clear) {
        const fade = ctx.createLinearGradient(0, 0, 0, Math.max(1, top.extent));
        fade.addColorStop(0, light);
        fade.addColorStop(1, clear);
        ctx.save();
        ctx.clip();
        ctx.lineWidth = 2 * (Math.max(0, ringW) + 0.5);
        ctx.strokeStyle = fade;
        ctx.stroke();
        ctx.restore();
      }

      const ring = String(props.get("--sq-ring")).trim();
      if (ringW > 0 && ring) {
        /* Clip first, then stroke at double width: a stroke straddles its path, and the outer half
         * would be cut off by the background painting area anyway. This lands the whole ring just
         * inside the curve, at the width asked for, with no second edge. */
        ctx.save();
        ctx.clip();
        // The clip is always the closed shape; only the stroke leaves the top out (`traceOpenTop`).
        if (String(props.get("--sq-ring-open")).trim() === "top") traceOpenTop(ctx, w, h, top, bottom);
        ctx.lineWidth = ringW * 2;
        ctx.strokeStyle = ring;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  },
);
