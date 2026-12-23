// Zeigt ein PDF direkt in der App (am iPhone gibt es sonst nur das Teilen-Fenster).
// pdfZeigen(file) öffnet die Ansicht, Teilen ist dort ein eigener Knopf. Bibliothek: pdf.js 4.10.38 (Apache 2.0)
(() => {
  const BASIS = new URL('.', document.currentScript.src).href;
  const CSS = `.pdfa{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;background:#55505a;color:#fff;font-size:17px}
.pdfa-bar{display:flex;align-items:center;gap:8px;background:#1d1524;padding:calc(env(safe-area-inset-top) + 8px) 12px 8px}
.pdfa-bar button{border:0;border-radius:12px;background:#43364d;color:#fff;font:inherit;font-weight:700;min-height:46px;min-width:46px;padding:0 14px;cursor:pointer}
.pdfa-bar button:disabled{opacity:.4}.pdfa-bar .pdfa-teil{background:#fff;color:#1d1524}.pdfa-bar .pdfa-luft{flex:1}
.pdfa-bar button:focus-visible{outline:3px solid #ffc72c;outline-offset:2px}
.pdfa-seiten{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:10px 10px calc(env(safe-area-inset-bottom) + 20px)}
.pdfa-seite{background:#fff;margin:0 auto 10px;box-shadow:0 1px 5px rgba(0,0,0,.4)}.pdfa-seite canvas{display:block;width:100%;height:100%}
.pdfa-info{text-align:center;padding:40px 20px}`;
  let lib;
  const lade = () => lib ||= import(BASIS + 'pdf.min.mjs').then(l => { l.GlobalWorkerOptions.workerSrc = BASIS + 'pdf.worker.min.mjs'; return l; }).catch(e => { lib = null; throw e; });
  const speichern = file => { const url = URL.createObjectURL(file), a = Object.assign(document.createElement('a'), { href: url, download: file.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
  const teilbar = file => !!navigator.canShare?.({ files: [file] });
  const teilen = async file => { if (!teilbar(file)) return speichern(file); try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') speichern(file); } };

  // Am Handy ansehen, am Computer wie gewohnt herunterladen
  window.pdfZeigen = async file => {
    if (!matchMedia('(pointer:coarse)').matches) return speichern(file);
    if (!document.getElementById('pdfa-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'pdfa-css', textContent: CSS }));
    const vorher = document.activeElement, rollen = document.body.style.overflow;
    const w = Object.assign(document.createElement('div'), { className: 'pdfa' });
    w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-label', 'PDF');
    w.innerHTML = `<div class="pdfa-bar"><button type="button" class="pdfa-zu">Schließen</button><span class="pdfa-luft"></span><button type="button" class="pdfa-klein" aria-label="Kleiner" disabled>−</button><button type="button" class="pdfa-gross" aria-label="Größer" disabled>+</button><button type="button" class="pdfa-teil">${teilbar(file) ? 'Teilen' : 'Speichern'}</button></div><div class="pdfa-seiten"><div class="pdfa-info">PDF wird geöffnet…</div></div>`;
    const q = s => w.querySelector(s), feld = q('.pdfa-seiten');
    document.body.append(w); document.body.style.overflow = 'hidden'; q('.pdfa-zu').focus();
    let doc, seiten = [], zoom = 1, blick, offen = true;
    const zu = () => { if (!offen) return; offen = false; blick?.disconnect(); seiten.forEach(s => s.lauf?.cancel()); doc?.loadingTask.destroy(); removeEventListener('resize', legen); removeEventListener('keydown', taste); w.remove(); document.body.style.overflow = rollen; vorher?.focus?.(); };
    const taste = e => { if (e.key === 'Escape') zu(); };
    // Nur sichtbare Seiten zeichnen, damit auch viele Fahrer das Handy nicht belasten
    const male = async s => {
      s.lauf?.cancel(); const nr = s.nr = (s.nr || 0) + 1, v = s.seite.getViewport({ scale: 1 }), b = s.el.clientWidth;
      const f = Math.min(b / v.width * Math.min(devicePixelRatio * 1.5, 4), Math.sqrt(8e6 / (v.width * v.height))), p = s.seite.getViewport({ scale: f });
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(p.width), height: Math.round(p.height) });
      s.lauf = s.seite.render({ canvasContext: c.getContext('2d'), viewport: p });
      try { await s.lauf.promise; } catch (e) { if (e.name !== 'RenderingCancelledException') console.error(e); return; }
      if (offen && s.nr === nr) s.el.replaceChildren(c);
    };
    const leer = s => { s.nr = (s.nr || 0) + 1; s.lauf?.cancel(); s.el.replaceChildren(); };
    const legen = () => {
      const mx = feld.scrollWidth ? (feld.scrollLeft + feld.clientWidth / 2) / feld.scrollWidth : .5, my = feld.scrollHeight ? feld.scrollTop / feld.scrollHeight : 0, breit = feld.clientWidth - 20;
      for (const s of seiten) { const v = s.seite.getViewport({ scale: 1 }), b = Math.min(breit, 1000) * zoom; s.el.style.width = b + 'px'; s.el.style.height = b * v.height / v.width + 'px'; }
      feld.scrollLeft = mx * feld.scrollWidth - feld.clientWidth / 2; feld.scrollTop = my * feld.scrollHeight;
      q('.pdfa-klein').disabled = zoom <= 1; q('.pdfa-gross').disabled = zoom >= 4;
      seiten.forEach(s => s.da && male(s));
    };
    q('.pdfa-zu').onclick = zu; q('.pdfa-teil').onclick = () => teilen(file);
    q('.pdfa-klein').onclick = () => { zoom = Math.max(1, zoom / 1.5); if (zoom < 1.05) zoom = 1; legen(); };
    q('.pdfa-gross').onclick = () => { zoom = Math.min(4, zoom * 1.5); legen(); };
    addEventListener('resize', legen); addEventListener('keydown', taste);
    try {
      const l = await lade(), daten = await file.arrayBuffer(); if (!offen) return;
      doc = await l.getDocument({ data: daten, isEvalSupported: false }).promise; if (!offen) return doc.loadingTask.destroy();
      for (let i = 1; i <= doc.numPages; i++) seiten.push({ seite: await doc.getPage(i), el: Object.assign(document.createElement('div'), { className: 'pdfa-seite' }) });
      if (!offen) return;
      feld.replaceChildren(...seiten.map(s => s.el)); legen();
      blick = new IntersectionObserver(l => l.forEach(e => { const s = seiten.find(x => x.el === e.target); s.da = e.isIntersecting; s.da ? male(s) : leer(s); }), { root: feld, rootMargin: '400px' });
      seiten.forEach(s => blick.observe(s.el));
    } catch (e) { console.error(e); if (offen) feld.innerHTML = '<div class="pdfa-info">Das PDF kann hier nicht angezeigt werden. Oben kannst du es teilen oder speichern.</div>'; }
  };
})();
