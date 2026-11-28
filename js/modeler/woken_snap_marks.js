// Hover-woken snap points on the sketch canvas: a small + on each woken point
// (E.wokenLive, set by snapPt) and the dotted guide from the point the
// pointer is lined up with. Drawn just before the snap marker.
export function drawWokenSnaps(c, E, toPx) {
  if (!E._osnap && !(E.wokenLive && E.wokenLive.length)) return;
  if (!E.tool || E.tool === "select") return;
  c.save();
  c.strokeStyle = "#c8a018";
  c.lineWidth = 1.25;
  (E.wokenLive || []).forEach(function (p) {
    var q = toPx(p.u, p.v);
    c.beginPath(); c.moveTo(q.x - 4, q.y); c.lineTo(q.x + 4, q.y); c.moveTo(q.x, q.y - 4); c.lineTo(q.x, q.y + 4); c.stroke();
  });
  var guides = E._osnap && E._osnap.guides;
  if (guides && guides.length) {
    c.setLineDash([3, 4]);
    guides.forEach(function (g) {
      var a = toPx(g.from.u, g.from.v), b = toPx(g.to.u, g.to.v);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    });
  }
  c.restore();
}
