/* ==== GP RENPY v3.0 (separate file: loaded by one extra <script> line in index.html) ====
   Runs desktop Ren'Py games (7.5 to 8.6) in the browser: reads the game's version, packs its game/ folder
   into a game.zip, and boots it on the matching official Ren'Py web engine from the site's renpy/ folder. */
(function () {
  'use strict';
  function boot() {
    var $ = function (i) { return document.getElementById(i); };
    var run = $('run'), fIn = $('f');
    if (!run || !fIn || typeof fIn.onchange !== 'function' || typeof run.onclick !== 'function' || window.__gpRenpy) return;
    window.__gpRenpy = 1;
    var chip = document.querySelector('.ver');
    if (chip) chip.textContent = 'v3.0';

    var ENGS = null, RP = null, busy = false;
    var TD = new TextDecoder(), TE = new TextEncoder();
    var say = function (t) { try { msg(t); } catch (e) {} };
    var tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

    /* ---------- crc32 + a small "stored" zip writer that builds the game.zip ---------- */
    var CT = (function () {
      var t = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
      return t;
    })();
    function crc32(u) {
      var c = 0xFFFFFFFF;
      for (var i = 0; i < u.length; i++) c = CT[(c ^ u[i]) & 255] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    }
    function ZipW() { this.parts = []; this.n = 0; this.blobs = []; this.meta = []; this.off = 0; }
    ZipW.prototype.add = function (name, u8) {
      var nb = TE.encode(name), crc = crc32(u8), sz = u8.length;
      if (sz >= 0xFFFFFFF0 || this.off + sz + 200000 >= 0xFFFFFFF0) throw Error('This game is bigger than 4 GB, too big for the Ren\'Py browser engine.');
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, sz, true);
      h.setUint32(22, sz, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      this.meta.push({ nb: nb, crc: crc, sz: sz, off: this.off });
      var tot = 30 + nb.length + sz;
      this.parts.push(new Uint8Array(h.buffer), nb, u8);
      this.off += tot; this.n += tot;
      if (this.n > 48e6) { this.blobs.push(new Blob(this.parts)); this.parts = []; this.n = 0; }
    };
    ZipW.prototype.part = function () {
      if (this.parts.length) this.blobs.push(new Blob(this.parts));
      var p = { blob: new Blob(this.blobs), meta: this.meta, size: this.off };
      this.parts = []; this.blobs = []; this.meta = [];
      return p;
    };
    /* glue several parts (engine files + game files) into one real zip without copying their data */
    function assemble(list) {
      var off = 0, cd = [], cnt = 0, blobs = [];
      list.forEach(function (p) {
        blobs.push(p.blob);
        p.meta.forEach(function (m) {
          var c = new DataView(new ArrayBuffer(46));
          c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
          c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, m.crc, true);
          c.setUint32(20, m.sz, true); c.setUint32(24, m.sz, true); c.setUint16(28, m.nb.length, true); c.setUint32(42, off + m.off, true);
          cd.push(new Uint8Array(c.buffer), m.nb); cnt++;
        });
        off += p.size;
      });
      if (off + 200000 >= 0xFFFFFFF0) throw Error('This game is bigger than 4 GB, too big for the Ren\'Py browser engine.');
      if (cnt >= 65000) throw Error('This game has too many files (over 65000) for the Ren\'Py browser engine.');
      var cdSize = 0; cd.forEach(function (x) { cdSize += x.length; });
      var e = new DataView(new ArrayBuffer(22));
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, cnt, true); e.setUint16(10, cnt, true);
      e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
      blobs.push(new Blob(cd), new Blob([e.buffer]));
      return new Blob(blobs, { type: 'application/zip' });
    }

    /* ---------- find the Ren'Py game inside the picked archive ---------- */
    function rpDetect(m) {
      var re = /^((?:.*?\/)?)game\/[^\/]+\.(?:rpyc|rpa|rpy|rpymc)$/i, cnt = {}, best = null;
      m.forEach(function (v, k) { var q = k.match(re); if (q) cnt[q[1]] = (cnt[q[1]] || 0) + 1; });
      for (var d in cnt) if (best === null || cnt[d] > cnt[best] || (cnt[d] === cnt[best] && d.length < best.length)) best = d;
      return best;
    }

    /* ---------- read the game's Ren'Py version ---------- */
    async function rpVersion(src, D) {
      var lo = new Map(); src.forEach(function (v, k) { lo.set(k.toLowerCase(), k); });
      async function get(p) {
        var k = lo.get((D + p).toLowerCase()); if (!k) return null;
        var e = src.get(k); if (e.us > 3e6) return null;
        try { return TD.decode(await readEntry(src.file, e)); } catch (x) { return null; }
      }
      var t = await get('game/script_version.txt'), q;
      if (t && (q = t.match(/\(?\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/))) return { maj: +q[1], min: +q[2], pat: +q[3], exact: true, how: 'script_version.txt' };
      t = await get('renpy/__init__.py');
      if (t && (q = t.match(/version_tuple\s*=\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/))) return { maj: +q[1], min: +q[2], pat: +q[3], exact: true, how: 'renpy/__init__.py' };
      var ks = [...lo.keys()], py = 0, pm = 0, hit;
      for (var i = 0; i < ks.length; i++) {
        var k = ks[i];
        if (!py && /(^|\/)lib\/py3-/.test(k)) py = 3;
        if (!py && /(^|\/)lib\/(?:python2\.\d|windows-|linux-|mac-|py2-)/.test(k)) py = 2;
        if ((hit = k.match(/game\/cache\/bytecode-(\d)(\d+)\.rpyb$/))) { if (+hit[1] === 3) { py = 3; pm = +hit[2]; } else if (!py) py = 2; }
        else if (/game\/cache\/bytecode\.rpyb$/.test(k) && !py) py = 2;
        if (!pm && (hit = k.match(/(?:^|\/)(?:lib)?python3(\d{1,2})\.dll$|libpython3\.(\d+)/))) pm = +(hit[1] || hit[2]);
      }
      if (py === 2) return { maj: 7, min: 8, pat: 0, exact: false, how: 'Python 2 files (so Ren\'Py 7)' };
      if (py === 3) {
        var mn = pm >= 13 ? 6 : pm === 12 ? 4 : pm >= 10 ? 2 : 1;
        return { maj: 8, min: mn, pat: 0, exact: false, how: 'Python 3 files (so Ren\'Py 8)' };
      }
      return { maj: 0, min: 0, pat: 0, exact: false, how: 'no version info in the files' };
    }
    function rpPick(v) {
      if (!v.maj) return ENGS.filter(function (e) { return e.id === '8.3.7'; })[0] || ENGS[ENGS.length - 1];
      var mj = v.maj <= 7 ? 7 : 8, best = null, bd = 1e9;
      ENGS.filter(function (e) { return e.major === mj; }).forEach(function (e) {
        var d = Math.abs(e.minor - v.min) + (e.minor < v.min ? 0.01 : 0);
        if (d < bd) { bd = d; best = e; }
      });
      return best || ENGS[ENGS.length - 1];
    }

    /* ---------- pack the game's game/ folder, and (per engine) the engine's renpy/ package + main.py ---------- */
    async function rpPackGame(src, D) {
      var zw = new ZipW(), pre = D.toLowerCase() + 'game/', lo = new Set(), list = [];
      src.forEach(function (e, k) { lo.add(k.toLowerCase()); });
      src.forEach(function (e, k) {
        if (k.slice(0, pre.length).toLowerCase() !== pre) return;
        var rel = k.slice(pre.length), low = rel.toLowerCase(), base = low.split('/').pop();
        if (!rel || /^(cache|saves)\//.test(low) || base === 'thumbs.db' || base === '.ds_store') return;
        if (/\.rpym?$/.test(low) && lo.has((k + 'c').toLowerCase())) return;
        list.push([rel, e]);
      });
      if (!list.length) throw Error('The game/ folder is empty.');
      var done = 0, bytes = 0;
      for (var i = 0; i < list.length; i++) {
        var u = new Uint8Array(await readEntry(src.file, list[i][1]));
        zw.add('game/' + list[i][0], u);
        bytes += u.length; done++;
        if (done % 20 === 0) { say('Packing the game for the Ren\'Py engine… ' + done + ' / ' + list.length + ' files (' + Math.round(bytes / 1048576) + ' MB)'); await tick(); }
      }
      return zw.part();
    }
    async function rpEnginePart(eng) {
      var base = 'renpy/' + eng.id + '/', pk, main;
      try { pk = await fetchAsset(base + 'renpy-pkg.zip'); main = await fetchAsset(base + 'main.py'); }
      catch (e) { throw Error('The Ren\'Py ' + eng.id + ' engine files are missing from your site (' + base + '). Upload the renpy folder to the GitHub repo, next to index.html.'); }
      var blob = new Blob([pk]), m = await openZip(blob), zw = new ZipW();
      for (var ent of m) zw.add(ent[0], new Uint8Array(await readEntry(blob, ent[1])));
      zw.add('main.py', main);
      return zw.part();
    }

    /* ---------- build the in-memory site the player serves to the iframe ---------- */
    async function rpVm(eng, gz, f) {
      var base = 'renpy/' + eng.id + '/', m = new Map();
      async function get(name) {
        var isgz = eng.files.indexOf(name + '.gz') >= 0, u;
        try { u = await fetchAsset(base + name + (isgz ? '.gz' : '')); }
        catch (e) { throw Error('The Ren\'Py ' + eng.id + ' engine files are missing from your site (' + base + name + '). Upload the renpy folder to the GitHub repo, next to index.html.'); }
        return isgz ? await gunzip(u) : u;
      }
      var put = function (n, u) { m.set(n, { buf: ab(u), us: u.length }); };
      var html = TD.decode(await get('index.html'));
      html = html.replace(/<link\b[^>]*>/gi, '')
        .replace(/<img\b[^>]*presplash[^>]*>/i, '<img id="presplash" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">')
        .replace(/navigator\.serviceWorker\.register\s*\(/g, 'Promise.resolve(')   /* no service worker inside the game frame */
        .replace(/%%TITLE%%/g, 'Ren\'Py');
      html = html.replace(/(<script\b[^>]*?\ssrc=)([^\s"'>]+)/gi, '$1"$2"');   /* minified engine pages leave src unquoted, which the player's script inliner would miss */
      put('renpy.html', TE.encode(html));
      for (var i = 0; i < eng.files.length; i++) {
        var n = eng.files[i].replace(/\.gz$/, '');
        if (n === 'index.html' || n === 'main.py') continue;
        var u = await get(n);
        if (/\.js$/.test(n)) {
          /* the game frame gets its files from this page, so "x instanceof ArrayBuffer" is false there: make the check frame-proof */
          var js = TD.decode(u).replace(/([A-Za-z_$][\w$.]*) instanceof ArrayBuffer/g, '(Object.prototype.toString.call($1)==="[object ArrayBuffer]")');
          if (/-data\.js$/.test(n)) js = js.replace(/EM_PRELOAD_CACHE/g, 'gp_EM_PRELOAD_CACHE');   /* keep the engine's package cache out of your save snapshots */
          u = TE.encode(js);
        }
        put(n, u);
      }
      m.set('game.zip', { blob: gz, us: gz.size });
      m.file = f; m.engine = eng.id;
      return m;
    }
    function activate(vm, f, text) {
      zip = vm; root = ''; entry = 'renpy.html'; kind = 'renpy';
      lower = new Map([...vm.keys()].map(function (k) { return [k.toLowerCase(), k]; }));
      $('pickt').textContent = f.name;
      say(text);
      run.disabled = false;
    }
    function freeSource(src) {
      try {
        var any = src.values().next().value;
        if (any && any.p && SZ) {
          var FS = SZ.FS, w = function (d) {
            FS.readdir(d).forEach(function (n) {
              if (n === '.' || n === '..') return;
              var q = d + '/' + n;
              if (FS.isDir(FS.stat(q).mode)) { w(q); FS.rmdir(q); } else FS.unlink(q);
            });
          };
          w('/out'); SZ = null;
        }
      } catch (e) {}
    }

    /* ---------- engine picker (shows only for Ren'Py games) ---------- */
    var sel = document.createElement('select');
    sel.id = 'gprp'; sel.style.cssText = 'display:none;width:100%;padding:13px 14px;border-radius:14px;border:1px solid var(--ln);background:var(--sf2);color:var(--fg);font:inherit;font-size:15px';
    run.before(sel);
    function fillSel(auto) {
      sel.innerHTML = '';
      sel.add(new Option('Engine: automatic (Ren\'Py ' + auto.id + ')', ''));
      ENGS.forEach(function (e) { sel.add(new Option('Ren\'Py ' + e.id + (e.py === 2 ? ' (Python 2 games)' : ''), e.id)); });
      sel.value = ''; sel.style.display = 'block';
    }
    sel.onchange = async function () {
      if (!RP || busy) return;
      busy = true; run.disabled = true; sel.disabled = true;
      try {
        var eng = sel.value ? ENGS.filter(function (e) { return e.id === sel.value; })[0] : RP.auto;
        say('Loading the Ren\'Py ' + eng.id + ' engine…');
        var gzp = assemble([await rpEnginePart(eng), RP.game]);
        var vm = await rpVm(eng, gzp, RP.f);
        activate(vm, RP.f, RP.f.name + ': Ren\'Py game, running on the Ren\'Py ' + eng.id + ' engine. Ready.');
      } catch (e) { say('Error: ' + e.message); }
      busy = false; sel.disabled = false;
    };

    /* ---------- adopt the picked file when it is a desktop Ren'Py game ---------- */
    async function adopt(f) {
      var src = zip;
      if (!src || typeof src.keys !== 'function' || src.file !== f || !(kind === 'web' || (kind === 'rpgm' && root === null))) return;
      var D = rpDetect(src);
      if (D === null) return;
      busy = true; run.disabled = true;
      try {
        say('Ren\'Py game found. Reading its version…');
        if (!ENGS) {
          var r = await fetch('renpy/engines.json');
          if (!r.ok) throw Error('This looks like a Ren\'Py game, but renpy/engines.json is missing from your site. Upload the renpy folder to the GitHub repo, next to index.html.');
          ENGS = (await r.json()).engines;
        }
        var v = await rpVersion(src, D), auto = rpPick(v);
        var mb = 0; src.forEach(function (e, k) { if (k.toLowerCase().indexOf(D.toLowerCase() + 'game/') === 0) mb += e.us || 0; });
        mb = Math.round(mb / 1048576);
        var game = await rpPackGame(src, D);
        freeSource(src);
        var gz = assemble([await rpEnginePart(auto), game]);
        RP = { f: f, game: game, auto: auto };
        say('Loading the Ren\'Py ' + auto.id + ' engine…');
        var vm = await rpVm(auto, gz, f);
        var note = v.exact
          ? 'Ren\'Py ' + v.maj + '.' + v.min + '.' + v.pat + ' game (read from ' + v.how + ')'
          : 'Ren\'Py game (could not read the exact version: ' + v.how + ')';
        var warn = '';
        if (!v.exact) warn += ' If it will not start, pick another engine in the list above.';
        if (mb > 350) warn += ' Warning: ' + mb + ' MB of game files. Safari may run out of memory on big games.';
        fillSel(auto);
        activate(vm, f, f.name + ': ' + note + ', running on the Ren\'Py ' + auto.id + ' engine. Ready.' + warn);
      } catch (e) { say('Error: ' + e.message); run.disabled = true; }
      busy = false;
    }
    var oldCh = fIn.onchange;
    fIn.onchange = async function (e) {
      var f = e.target.files && e.target.files[0];
      RP = null; sel.style.display = 'none';
      var r = await oldCh.apply(this, arguments);
      if (f) { try { await adopt(f); } catch (x) { say('Error: ' + x.message); } }
      return r;
    };

    /* ---------- after Play: touch settings that suit visual novels ---------- */
    var oldRun = run.onclick;
    run.onclick = async function () {
      var r = await oldRun.apply(this, arguments);
      try {
        if (kind === 'renpy' && $('play').style.display === 'block') {
          ft = false; $('ft').textContent = 'Force touch: off';   /* native touch keeps the name-entry box and menu taps working */
          if (pad) $('tc').click();                                 /* a visual novel does not need the d-pad */
        }
      } catch (x) {}
      return r;
    };
    window.__gpRp = { crc32: crc32, ZipW: ZipW, rpDetect: rpDetect, rpVersion: rpVersion, rpPick: rpPick, rpPackGame: rpPackGame, rpEnginePart: rpEnginePart, assemble: assemble, rpVm: rpVm };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
