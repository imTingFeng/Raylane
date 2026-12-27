(function () {
  (new TextEncoder(), new TextDecoder(`utf-8`, { fatal: !0 }));
  function e(e) {
    let t = e instanceof Uint8Array ? e : new Uint8Array(e),
      n = ``;
    for (let e = 0; e < t.length; e += 8192) n += String.fromCharCode(...t.subarray(e, e + 8192));
    return btoa(n).replaceAll(`+`, `-`).replaceAll(`/`, `_`).replace(/=+$/u, ``);
  }
  function t(e) {
    if (!/^[A-Za-z0-9_-]+$/u.test(e)) throw Error(`Invalid binary field`);
    return Uint8Array.from(atob(e.replaceAll(`-`, `+`).replaceAll(`_`, `/`)), (e) =>
      e.charCodeAt(0),
    );
  }
  (new TextEncoder(), new TextDecoder(`utf-8`, { fatal: !0 }));
  var n = 194,
    r = 13;
  function i(e) {
    if (
      !e ||
      typeof e != `object` ||
      !(`iv` in e) ||
      typeof e.iv != `string` ||
      !(`body` in e) ||
      typeof e.body != `string`
    )
      throw Error(`Invalid encrypted reply`);
    let i = t(e.iv),
      a = t(e.body);
    if (i.length !== 12 || a.length < 16) throw Error(`Invalid encrypted reply`);
    let o = new Uint8Array(r + a.length);
    return ((o[0] = n), o.set(i, 1), o.set(a, r), o);
  }
  function a(t) {
    if (t[0] !== n || t.length < 29) throw Error(`Invalid encrypted reply`);
    return { iv: e(t.subarray(1, r)), body: e(t.subarray(r)) };
  }
  var o = 12288,
    s = 8388608,
    c = 12,
    l = 524288,
    u = new TextEncoder(),
    d = class {
      channel;
      host;
      fail;
      pending = new Map();
      serving = new Map();
      nextId = 0;
      tail = Promise.resolve();
      buffered = 0;
      partial = ``;
      stopped = !1;
      resume;
      constructor(e, t, n) {
        ((this.channel = e),
          (this.host = t),
          (this.fail = n),
          (e.bufferedAmountLowThreshold = l / 2),
          e.onDrain(() => this.resume?.()),
          e.onMessage((e) => {
            if (!this.stopped)
              try {
                if (
                  typeof e != `string` ||
                  e.length > 12289 ||
                  (e[0] !== `+` && e[0] !== `.`) ||
                  (e[0] === `+` && e.length !== 12289)
                )
                  throw Error(`Invalid fragment`);
                if (((this.partial += e.slice(1)), this.partial.length > s))
                  throw Error(`Oversized message`);
                if (e[0] === `+`) return;
                let t = JSON.parse(this.partial);
                if (
                  ((this.partial = ``),
                  !Array.isArray(t) ||
                    t.length !== 3 ||
                    !Number.isSafeInteger(t[0]) ||
                    t[0] < 1 ||
                    typeof t[1] != `string`)
                )
                  throw Error(`Invalid frame`);
                this.receive(t[0], t[1], t[2]);
              } catch {
                n();
              }
          }));
      }
      close() {
        ((this.stopped = !0), (this.partial = ``), this.resume?.());
        for (let e of this.serving.values()) e.abort();
        this.serving.clear();
        for (let e of this.pending.values()) {
          let t = Error(`WebRTC connection closed.`);
          (e.cleanup(), e.reject(t), e.stream?.error(t));
        }
        this.pending.clear();
      }
      send(e, t, n = null, r) {
        let i = JSON.stringify([e, t, n]);
        if (this.stopped || i.length > s || this.buffered + i.length > 2 * s)
          return (this.fail(), Promise.reject(Error(`WebRTC queue unavailable.`)));
        this.buffered += i.length;
        let a = this.tail
          .then(async () => {
            for (let e = 0; e < i.length; e += o) {
              if (
                (!this.stopped &&
                  this.channel.bufferedAmount > l &&
                  (await new Promise((e) => {
                    let t = setTimeout(this.fail, 1e4);
                    this.resume = () => {
                      ((this.resume = void 0), clearTimeout(t), e());
                    };
                  })),
                this.stopped)
              )
                throw Error(`WebRTC connection closed.`);
              if (r?.aborted) {
                e > 0 && this.fail();
                return;
              }
              this.channel.send((e + o < i.length ? `+` : `.`) + i.slice(e, e + o));
            }
          })
          .finally(() => {
            this.buffered -= i.length;
          });
        return ((this.tail = a.catch(this.fail)), a);
      }
      request(e, t, n) {
        if ((n.throwIfAborted(), this.host || this.stopped || this.pending.size >= c))
          throw Error(`WebRTC connection unavailable.`);
        let r = ++this.nextId;
        return new Promise((i, a) => {
          let o = () => {
            let e = this.pending.get(r);
            e &&
              (e.cleanup(),
              a(n.reason),
              e.stream?.error(n.reason),
              this.send(r, `cancel`).catch(this.fail));
          };
          (this.pending.set(r, {
            resolve: i,
            reject: a,
            cleanup: () => {
              (this.pending.delete(r), n.removeEventListener(`abort`, o));
            },
          }),
            n.addEventListener(`abort`, o, { once: !0 }),
            this.send(r, e, t, n).catch(this.fail));
        });
      }
      receive(e, t, n) {
        if (this.host) {
          if (t === `cancel`) {
            this.serving.get(e)?.abort();
            return;
          }
          if (
            (t !== `exchange` && t !== `events`) ||
            this.serving.has(e) ||
            this.serving.size >= c
          ) {
            this.fail();
            return;
          }
          let r = new AbortController();
          (this.serving.set(e, r),
            this.serve(this.host, e, t, n, r.signal)
              .catch(this.fail)
              .finally(() => this.serving.delete(e)));
          return;
        }
        let r = this.pending.get(e);
        if (r) {
          if (t === `start` && !r.stream) {
            let t = new ReadableStream(
              {
                start: (e) => {
                  r.stream = e;
                },
                cancel: () => (r.cleanup(), this.send(e, `cancel`)),
              },
              { highWaterMark: 128 },
            );
            r.resolve(new Response(t, { headers: { "Content-Type": `text/event-stream` } }));
          } else if (t === `event` && r.stream) {
            if ((r.stream.desiredSize ?? 0) <= 0) throw Error(`Slow event consumer.`);
            r.stream.enqueue(
              u.encode(
                `data: ` +
                  JSON.stringify(n) +
                  `

`,
              ),
            );
          } else if (t === `end` && r.stream) (r.stream.close(), r.cleanup());
          else if (t === `reply` && !r.stream) (r.resolve(new Response(i(n))), r.cleanup());
          else if (t === `error` && typeof n == `number` && n >= 400 && n <= 599)
            (r.stream?.error(Error(`Direct stream interrupted.`)),
              r.resolve(new Response(null, { status: n })),
              r.cleanup());
          else throw Error(`Unknown WebRTC message.`);
        }
      }
      async serve(e, t, n, r, i) {
        try {
          if (n === `exchange`) {
            let n = await e.exchange(r);
            i.aborted || (await this.send(t, `reply`, n));
          } else {
            let n = await e.events(r, i);
            if (i.aborted) return;
            await this.send(t, `start`);
            for await (let e of n) {
              if (i.aborted) return;
              await this.send(t, `event`, e, i);
            }
            i.aborted || (await this.send(t, `end`));
          }
        } catch (e) {
          if (i.aborted) return;
          let n =
            e instanceof Error && `status` in e && typeof e.status == `number` ? e.status : 503;
          await this.send(t, `error`, n);
        }
      }
    },
    f = `stun:stun.cloudflare.com:3478`,
    p = 48,
    m = 3500,
    h = 1e4;
  function g(e) {
    let t = e.trim().replace(/^\[|\]$/gu, ``);
    return t.toLowerCase().startsWith(`::ffff:`) ? t.slice(7) : t;
  }
  function _(e) {
    let t = e.split(`.`);
    if (t.length !== 4) return null;
    let n = [];
    for (let e of t) {
      if (!/^(?:0|[1-9]\d{0,2})$/u.test(e)) return null;
      let t = Number(e);
      if (t < 0 || t > 255) return null;
      n.push(t);
    }
    return [n[0], n[1], n[2], n[3]];
  }
  function v(e) {
    if (!e.includes(`:`)) return null;
    let t = e.toLowerCase().split(`::`);
    if (t.length > 2) return null;
    let n = (e) => {
        if (e.length === 0) return [];
        let t = e.split(`:`),
          n = [];
        for (let e = 0; e < t.length; e++) {
          let r = t[e];
          if (r.includes(`.`)) {
            if (e !== t.length - 1) return null;
            let i = _(r);
            if (!i) return null;
            n.push((i[0] << 8) | i[1], (i[2] << 8) | i[3]);
          } else {
            if (!/^[0-9a-f]{1,4}$/u.test(r)) return null;
            n.push(Number.parseInt(r, 16));
          }
        }
        return n;
      },
      r = n(t[0]);
    if (!r) return null;
    if (t.length === 1) return r.length === 8 ? r : null;
    let i = n(t[1]);
    if (!i) return null;
    let a = 8 - (r.length + i.length);
    return a < 1 ? null : [...r, ...Array(a).fill(0), ...i];
  }
  function y(e) {
    let t = g(e),
      n = _(t);
    if (n) {
      let [e, t] = n;
      return {
        family: 4,
        excluded:
          e === 0 ||
          e === 127 ||
          (e === 169 && t === 254) ||
          (e === 198 && (t === 18 || t === 19)) ||
          e >= 224,
        isPrivate:
          e === 10 ||
          (e === 100 && t >= 64 && t <= 127) ||
          (e === 172 && t >= 16 && t <= 31) ||
          (e === 192 && t === 168),
      };
    }
    let r = v(t);
    if (!r) return null;
    let i = r.every((e) => e === 0),
      a =
        r[0] === 0 &&
        r[1] === 0 &&
        r[2] === 0 &&
        r[3] === 0 &&
        r[4] === 0 &&
        r[5] === 0 &&
        r[6] === 0 &&
        r[7] === 1,
      o = r[0],
      s = (o & 65472) == 65152,
      c = (o & 65280) == 65280,
      l = (o & 65024) == 64512;
    return { family: 6, excluded: i || a || s || c, isPrivate: l };
  }
  function b(e, t = {}) {
    let n = e.includes(`\r
`)
        ? `\r
`
        : `
`,
      r = t.allowPrivatePeers !== !1,
      i = [],
      a = [];
    for (let t of e.split(/\r?\n/u)) {
      if (!t.startsWith(`a=candidate:`)) {
        i.push(t);
        continue;
      }
      let e = t.split(/\s+/u),
        [, n, o, , s, c, l, u] = e;
      if (
        n !== `1` ||
        o?.toLowerCase() !== `udp` ||
        !s ||
        !c ||
        !/^\d{1,5}$/u.test(c) ||
        l !== `typ` ||
        (u !== `host` && u !== `srflx`)
      )
        continue;
      let d = Number(c);
      if (!Number.isInteger(d) || d < 1024 || d > 65535) continue;
      let f = y(s);
      if (!f || f.excluded || (!r && f.isPrivate)) continue;
      let p = e.indexOf(`raddr`, 8),
        m = p === -1 ? void 0 : e[p + 1];
      if (m) {
        let t = y(m),
          n =
            u === `srflx` &&
            (m === `0.0.0.0` || m === `::`) &&
            e[p + 2] === `rport` &&
            e[p + 3] === `0`;
        if (t?.excluded && !n) continue;
      }
      let h = t;
      if (!r && m) {
        let t = [...e];
        t[p + 1] = f.family === 6 ? `::` : `0.0.0.0`;
        let n = t.indexOf(`rport`, p + 2);
        (n !== -1 && n + 1 < t.length && (t[n + 1] = `0`), (h = t.join(` `)));
      }
      let g = u === `srflx` ? 0 : f.isPrivate ? 2 : 1;
      a.push({ priority: g, line: h });
    }
    if (a.length === 0) throw Error(`No usable WebRTC ICE candidates gathered.`);
    a.sort((e, t) => e.priority - t.priority);
    let o = a.slice(0, p).map((e) => e.line),
      s = i.length > 0 && i[i.length - 1] === ``;
    return [...(s ? i.slice(0, -1) : i), ...o, ...(s ? [``] : [])].join(n);
  }
  async function x(e = {}) {
    let t = e.PeerConnection ?? globalThis.RTCPeerConnection;
    if (typeof t != `function`) throw Error(`WebRTC is not supported in this browser.`);
    let n = e.stunUrl === void 0 ? f : e.stunUrl,
      r = Math.max(500, e.gatheringTimeoutMs ?? m),
      i = Math.max(1e3, e.negotiationTimeoutMs ?? h),
      a = new t({ iceServers: n ? [{ urls: n }] : [] }),
      o = a.createDataChannel(`raylane.remote.v1`, { negotiated: !0, id: 0, ordered: !0 }),
      s = new AbortController(),
      { signal: c } = s,
      l,
      u,
      p = new Promise((e, t) => {
        ((l = e), (u = t));
      });
    p.catch(() => void 0);
    let g,
      _ = () => {
        if (!c.aborted) {
          (g !== void 0 && (clearTimeout(g), (g = void 0)),
            s.abort(),
            u(Error(`WebRTC connection closed.`)),
            v.close());
          try {
            o.close();
          } catch {}
          try {
            a.close();
          } catch {}
        }
      };
    g = setTimeout(_, i);
    let v = new d(
      {
        get bufferedAmount() {
          return o.bufferedAmount;
        },
        set bufferedAmountLowThreshold(e) {
          o.bufferedAmountLowThreshold = e;
        },
        onDrain: (e) => {
          o.onbufferedamountlow = e;
        },
        onMessage: (e) => {
          o.onmessage = (t) => e(t.data);
        },
        send: (e) => o.send(e),
      },
      void 0,
      _,
    );
    ((o.onopen = () => {
      (g !== void 0 && (clearTimeout(g), (g = void 0)), l());
    }),
      (o.onclose = _),
      (o.onerror = _),
      (a.onconnectionstatechange = () => {
        (a.connectionState === `failed` || a.connectionState === `closed`) && _();
      }),
      (a.oniceconnectionstatechange = () => {
        (a.iceConnectionState === `failed` || a.iceConnectionState === `closed`) && _();
      }));
    let y = async () => {
      a.iceGatheringState !== `complete` &&
        (await new Promise((e, t) => {
          let n = !1,
            i = () => {
              n ||
                ((n = !0),
                clearTimeout(s),
                c.removeEventListener(`abort`, o),
                (a.onicegatheringstatechange = null),
                (a.onicecandidate = null),
                e());
            },
            o = () => {
              n ||
                ((n = !0),
                clearTimeout(s),
                (a.onicegatheringstatechange = null),
                (a.onicecandidate = null),
                t(Error(`WebRTC negotiation cancelled.`)));
            },
            s = setTimeout(i, r);
          (c.addEventListener(`abort`, o, { once: !0 }),
            (a.onicegatheringstatechange = () => {
              a.iceGatheringState === `complete` && i();
            }),
            (a.onicecandidate = (e) => {
              e.candidate === null && i();
            }),
            c.aborted && o());
        }));
    };
    return {
      closed: c,
      open: p,
      async offer() {
        c.throwIfAborted();
        let t = await a.createOffer();
        return (
          c.throwIfAborted(),
          await a.setLocalDescription(t),
          await y(),
          c.throwIfAborted(),
          b(a.localDescription?.sdp ?? t.sdp ?? ``, e)
        );
      },
      async answer() {
        throw Error(`Browser WebRTC peer operates in client offer mode only.`);
      },
      async accept(e) {
        (c.throwIfAborted(), await a.setRemoteDescription({ type: `answer`, sdp: e }), await p);
      },
      request(e, t, n) {
        return v.request(e, t, AbortSignal.any([c, n]));
      },
      close: _,
    };
  }
  var S = class {
    post;
    createPeer;
    onStreamOpen;
    peer = null;
    activeGen = 0;
    requests = new Map();
    constructor(e, t = x, n) {
      ((this.post = e), (this.createPeer = t), (this.onStreamOpen = n));
    }
    closeAll() {
      (this.activeGen++, this.teardownActivePeer());
    }
    teardownActivePeer() {
      for (let e of this.requests.values()) e.abort();
      this.requests.clear();
      let e = this.peer;
      ((this.peer = null), e?.close());
    }
    handle(e) {
      switch (e.type) {
        case `rtc.connect`:
          this.startOffer(e.gen, e.allowPrivatePeers);
          return;
        case `rtc.answer`:
          this.acceptAnswer(e.gen, e.sdp);
          return;
        case `rtc.close`:
          e.gen >= this.activeGen && ((this.activeGen = e.gen), this.teardownActivePeer());
          return;
        case `rtc.request`:
          this.runRequest(e.id, e.gen, e.route, e.wire);
          return;
        case `rtc.cancel`: {
          let t = this.requests.get(e.id);
          t && (this.requests.delete(e.id), t.abort());
          return;
        }
      }
    }
    async startOffer(e, t) {
      (this.teardownActivePeer(), (this.activeGen = e));
      let n;
      try {
        if (((n = await this.createPeer({ allowPrivatePeers: t })), this.activeGen !== e)) {
          n.close();
          return;
        }
        ((this.peer = n),
          n.closed.addEventListener(
            `abort`,
            () => {
              if (this.peer === n) {
                this.peer = null;
                for (let e of this.requests.values()) e.abort();
                this.requests.clear();
              }
              this.activeGen === e && this.post({ type: `rtc.state`, gen: e, state: `closed` });
            },
            { once: !0 },
          ));
        let r = await n.offer();
        if (this.activeGen !== e || n.closed.aborted) {
          n.close();
          return;
        }
        this.post({ type: `rtc.offer`, gen: e, sdp: r });
      } catch (t) {
        (n?.close(),
          this.peer === n && (this.peer = null),
          this.activeGen === e &&
            this.post({
              type: `rtc.offer`,
              gen: e,
              error: t instanceof Error ? t.message : `WebRTC offer failed.`,
            }));
      }
    }
    async acceptAnswer(e, t) {
      let n = this.peer;
      if (!n || this.activeGen !== e || n.closed.aborted)
        this.post({ type: `rtc.state`, gen: e, state: `closed` });
      else
        try {
          if ((await n.accept(t), this.activeGen !== e || this.peer !== n || n.closed.aborted))
            return;
          this.post({ type: `rtc.state`, gen: e, state: `open` });
        } catch {
          (this.peer === n ? this.teardownActivePeer() : n.close(),
            this.activeGen === e && this.post({ type: `rtc.state`, gen: e, state: `closed` }));
        }
    }
    async runRequest(e, t, n, r) {
      let i = this.peer;
      if (!i || this.activeGen !== t || i.closed.aborted) {
        n === `exchange`
          ? this.post({ type: `rtc.response`, id: e, ok: !1, status: 0, error: `WebRTC closed.` })
          : this.post({ type: `rtc.end`, id: e, error: `WebRTC closed.` });
        return;
      }
      let a = new AbortController();
      this.requests.set(e, a);
      try {
        let t = await i.request(n, r, a.signal);
        if (n === `exchange`) {
          if (!t.ok) {
            this.post({ type: `rtc.response`, id: e, ok: !1, status: t.status });
            return;
          }
          let n = await t.arrayBuffer();
          this.post({ type: `rtc.response`, id: e, ok: !0, status: t.status, body: n }, [n]);
          return;
        }
        if (!t.ok || !t.body) {
          this.post({
            type: `rtc.end`,
            id: e,
            status: t.status,
            error: `Host returned ${t.status}`,
          });
          return;
        }
        this.onStreamOpen?.(e);
        let o = t.body.pipeThrough(new TextDecoderStream()).getReader();
        try {
          for (; !a.signal.aborted;) {
            let t = await o.read();
            if (t.done) break;
            t.value && this.post({ type: `rtc.chunk`, id: e, text: t.value });
          }
          this.post({ type: `rtc.end`, id: e });
        } finally {
          await o.cancel().catch(() => void 0);
        }
      } catch (t) {
        if (a.signal.aborted) return;
        let r = t instanceof Error ? t.message : `WebRTC request failed.`;
        n === `exchange`
          ? this.post({ type: `rtc.response`, id: e, ok: !1, status: 0, error: r })
          : this.post({ type: `rtc.end`, id: e, error: r });
      } finally {
        this.requests.delete(e);
      }
    }
  };
  function C(e, t) {
    let n = new S(
      (t) => {
        t.type === `rtc.response` && t.body ? e({ ...t, body: a(new Uint8Array(t.body)) }) : e(t);
      },
      t,
      (t) => e({ type: `rtc.started`, id: t }),
    );
    return (e) => n.handle(e);
  }
  var w = globalThis,
    T = w.webkit.messageHandlers.raylaneRtc;
  ((w.raylaneRtc = C((e) => T.postMessage(e))), T.postMessage({ type: `rtc.ready` }));
})();
