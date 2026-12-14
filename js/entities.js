// Spatial grid and shape drawing helpers for NEON OVERDRIVE

window.NeonEntities = (() => {
  // Fast spatial hash grid for O(1) neighbor queries
  class SpatialGrid {
    constructor(cellSize = 96) {
      this.cellSize = cellSize;
      this.cells = new Map();
    }

    clear() {
      this.cells.clear();
    }

    _key(cx, cy) {
      return (cx + 50000) * 100000 + (cy + 50000);
    }

    insert(entity) {
      const cx = Math.floor(entity.x / this.cellSize);
      const cy = Math.floor(entity.y / this.cellSize);
      const key = this._key(cx, cy);
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = [];
        this.cells.set(key, bucket);
      }
      bucket.push(entity);
    }

    query(x, y, radius) {
      const minX = Math.floor((x - radius) / this.cellSize);
      const maxX = Math.floor((x + radius) / this.cellSize);
      const minY = Math.floor((y - radius) / this.cellSize);
      const maxY = Math.floor((y + radius) / this.cellSize);
      const results = [];

      for (let cx = minX; cx <= maxX; cx++) {
        for (let cy = minY; cy <= maxY; cy++) {
          const bucket = this.cells.get(this._key(cx, cy));
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              results.push(bucket[i]);
            }
          }
        }
      }
      return results;
    }
  }

  // Polygon & neon shape rendering helpers
  function drawPolygon(ctx, x, y, radius, sides, rotation = 0) {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i * Math.PI * 2) / sides;
      const px = x + Math.cos(a) * radius;
      const py = y + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawEnemyShape(ctx, e) {
    const r = e.radius;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.angle);

    const flash = e.hitFlash > 0;
    const strokeCol = flash ? '#ffffff' : (e.slowTimer > 0 ? '#7dd3fc' : e.color);
    const fillCol = flash ? 'rgba(255,255,255,0.85)' : e.elite ? 'rgba(255, 215, 0, 0.16)' : '#090b12';

    ctx.lineWidth = e.boss ? 3.2 : e.elite ? 2.6 : 2;
    ctx.strokeStyle = strokeCol;
    ctx.fillStyle = fillCol;

    if (e.boss) {
      ctx.shadowColor = strokeCol;
      ctx.shadowBlur = 16;
    }

    if (e.shape === 'triangle') {
      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(-r * 0.85, r * 0.78);
      ctx.lineTo(-r * 0.5, 0);
      ctx.lineTo(-r * 0.85, -r * 0.78);
      ctx.closePath();
    } else if (e.shape === 'hex') {
      drawPolygon(ctx, 0, 0, r, 6, 0);
    } else if (e.shape === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(r * 1.1, 0);
      ctx.lineTo(0, r * 0.78);
      ctx.lineTo(-r * 1.1, 0);
      ctx.lineTo(0, -r * 0.78);
      ctx.closePath();
    } else if (e.shape === 'star') {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const rad = i % 2 === 0 ? r * 1.1 : r * 0.48;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else if (e.shape === 'chevron') {
      ctx.beginPath();
      ctx.moveTo(r * 1.25, 0);
      ctx.lineTo(-r * 0.65, r * 0.9);
      ctx.lineTo(-r * 0.15, 0);
      ctx.lineTo(-r * 0.65, -r * 0.9);
      ctx.closePath();
    } else if (e.shape === 'pentagon') {
      drawPolygon(ctx, 0, 0, r, 5, e.spin * 1.4);
    } else if (e.shape === 'octagon') {
      drawPolygon(ctx, 0, 0, r, 8, Math.PI / 8);
    } else if (e.boss) {
      // Multi-layered cyber boss geometry
      drawPolygon(ctx, 0, 0, r, 8, 0);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      drawPolygon(ctx, 0, 0, r * 0.62, 4, Math.PI / 4 + e.spin * 1.5);
      ctx.strokeStyle = '#00f5ff';
      ctx.stroke();
      ctx.restore();
      return;
    }

    ctx.fill();
    // Soft outer glow pass, then the crisp line on top
    const lw = ctx.lineWidth;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = lw + 5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = lw;
    ctx.stroke();

    // Inner core accent for elites
    if (e.elite) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd700';
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPlayerShip(ctx, p, time) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);

    const invulnBlink = p.invulnTimer > 0 && Math.floor(time * 24) % 2 === 0;
    if (invulnBlink) ctx.globalAlpha = 0.45;

    const mainCol = p.overdriveTimer > 0 ? '#ffbe0b' : p.color;
    const accentCol = p.overdriveTimer > 0 ? '#ff2a85' : p.accent;

    // Thruster flame
    const flicker = 0.75 + Math.sin(time * 45) * 0.25;
    ctx.beginPath();
    ctx.moveTo(-12, -5);
    ctx.lineTo(-22 - 10 * flicker, 0);
    ctx.lineTo(-12, 5);
    ctx.closePath();
    ctx.fillStyle = accentCol;
    ctx.shadowColor = accentCol;
    ctx.shadowBlur = 14;
    ctx.fill();

    // Outer neon hull
    ctx.shadowColor = mainCol;
    ctx.shadowBlur = p.overdriveTimer > 0 ? 28 : 16;
    ctx.strokeStyle = mainCol;
    ctx.fillStyle = '#090d1a';
    ctx.lineWidth = 2.5;

    ctx.beginPath();
    if (p.shipId === 'nova') {
      ctx.moveTo(19, 0);
      ctx.lineTo(5, 15);
      ctx.lineTo(-14, 13);
      ctx.lineTo(-9, 0);
      ctx.lineTo(-14, -13);
      ctx.lineTo(5, -15);
    } else if (p.shipId === 'volt') {
      ctx.moveTo(22, 0);
      ctx.lineTo(-8, 14);
      ctx.lineTo(-3, 5);
      ctx.lineTo(-16, 0);
      ctx.lineTo(-3, -5);
      ctx.lineTo(-8, -14);
    } else {
      ctx.moveTo(21, 0);
      ctx.lineTo(-13, 13);
      ctx.lineTo(-7, 0);
      ctx.lineTo(-13, -13);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Precision Bullet-Hell Core Hitbox (center dot)
    ctx.beginPath();
    ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = accentCol;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();

    // Overdrive aura ring
    if (p.overdriveTimer > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 30 + Math.sin(time * 18) * 4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 190, 11, 0.75)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -time * 60;
      ctx.stroke();
      ctx.restore();
    }
  }

  return {
    SpatialGrid,
    drawPolygon,
    drawEnemyShape,
    drawPlayerShip,
  };
})();
