// Runs first in every package connector (connector.rs): the web-shaped API a connector uses (fetch, Response, WebSocket, timers,
// console) and `connector`, over one raw host call (`__host(op, json)`), which it then takes out of reach. Events from the host
// (a fetch done, a timer, a socket frame, a command) come back through `__infopanel_dispatch`.
(function () {
  "use strict";
  var host = globalThis.__host;
  delete globalThis.__host;
  var call = function (op, args) {
    var reply = JSON.parse(host(op, JSON.stringify(args || {})));
    if (reply.error) throw new Error(reply.error);
    return reply.ok;
  };
  var next = 1;
  var fetches = {}, timers = {}, sockets = {}, commands = {}, reads = {};

  // UTF-8 and base64 by hand: the runtime has no TextEncoder or atob.
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function fromBase64(text) {
    var clean = String(text).replace(/[^A-Za-z0-9+/]/g, ""), out = new Uint8Array(Math.floor((clean.length * 3) / 4)), j = 0;
    for (var i = 0; i < clean.length; i += 4) {
      var n = 0;
      for (var k = 0; k < 4; k++) n = (n << 6) | (i + k < clean.length ? B64.indexOf(clean[i + k]) : 0);
      if (j < out.length) out[j++] = (n >> 16) & 255;
      if (j < out.length) out[j++] = (n >> 8) & 255;
      if (j < out.length) out[j++] = n & 255;
    }
    return out;
  }
  function toBase64(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
    }
    return out;
  }
  function utf8(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += "%" + ("0" + bytes[i].toString(16)).slice(-2);
    try { return decodeURIComponent(s); } catch (e) { return String.fromCharCode.apply(null, bytes); }
  }
  function bytesOf(v) {
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return null;
  }

  function Response(r) {
    var headers = r.headers || {};
    this.status = r.status;
    this.ok = r.status >= 200 && r.status < 300;
    this.headers = Object.freeze({ get: function (name) { var v = headers[String(name).toLowerCase()]; return v === undefined ? null : v; } });
    this._text = r.base64 == null ? r.text || "" : null;
    this._base64 = r.base64 == null ? null : r.base64;
  }
  Response.prototype.text = function () { return Promise.resolve(this._text != null ? this._text : utf8(fromBase64(this._base64))); };
  Response.prototype.json = function () { return this.text().then(JSON.parse); };
  Response.prototype.arrayBuffer = function () {
    if (this._base64 != null) return Promise.resolve(fromBase64(this._base64).buffer);
    var t = unescape(encodeURIComponent(this._text)), b = new Uint8Array(t.length);
    for (var i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
    return Promise.resolve(b.buffer);
  };

  globalThis.fetch = function (url, init) {
    init = init || {};
    return new Promise(function (resolve, reject) {
      var id = next++;
      var body = init.body;
      if (body != null && typeof body !== "string") {
        var bytes = bytesOf(body);
        body = bytes ? utf8(bytes) : JSON.stringify(body);
      }
      try {
        call("fetch", {
          id: id, url: String(url), method: init.method || "GET",
          headers: init.headers && typeof init.headers === "object" ? init.headers : {},
          body: body == null ? null : body,
          connection: Number.isInteger(init.connection) ? init.connection : undefined,
          timeout: Number(init.timeout) > 0 ? Number(init.timeout) : undefined,
        });
        fetches[id] = { resolve: resolve, reject: reject };
      } catch (e) { reject(e); }
    });
  };

  function timer(repeat) {
    return function (fn, ms) {
      var rest = Array.prototype.slice.call(arguments, 2), id = next++;
      if (typeof fn !== "function") throw new TypeError("a timer needs a function");
      timers[id] = { fn: function () { fn.apply(null, rest); }, repeat: repeat };
      call("timer", { id: id, ms: Math.max(0, Number(ms) || 0), repeat: repeat });
      return id;
    };
  }
  globalThis.setTimeout = timer(false);
  globalThis.setInterval = timer(true);
  globalThis.clearTimeout = globalThis.clearInterval = function (id) {
    if (!timers[id]) return;
    delete timers[id];
    call("clearTimer", { id: id });
  };
  globalThis.queueMicrotask = function (fn) { Promise.resolve().then(fn); };

  function WebSocket(url, options) {
    this.id = next++;
    this.url = String(url);
    this.readyState = 0;
    this.binaryType = "arraybuffer";
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    sockets[this.id] = this;
    var o = options || {};
    call("wsOpen", { id: this.id, url: this.url, connection: Number.isInteger(o.connection) ? o.connection : undefined });
  }
  WebSocket.prototype.send = function (data) {
    if (this.readyState !== 1) throw new Error("the WebSocket isn't open");
    var bytes = bytesOf(data);
    call("wsSend", bytes ? { id: this.id, base64: toBase64(bytes) } : { id: this.id, text: String(data) });
  };
  WebSocket.prototype.close = function () {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    call("wsClose", { id: this.id });
  };
  WebSocket.CONNECTING = 0; WebSocket.OPEN = 1; WebSocket.CLOSING = 2; WebSocket.CLOSED = 3;
  globalThis.WebSocket = WebSocket;

  function log(level) {
    return function () {
      var parts = Array.prototype.map.call(arguments, function (p) {
        if (typeof p === "string") return p;
        if (p instanceof Error) return String(p);
        try { return JSON.stringify(p); } catch (e) { return String(p); }
      });
      call("log", { level: level, message: parts.join(" ") });
    };
  }
  globalThis.console = Object.freeze({ log: log("log"), info: log("info"), warn: log("warn"), error: log("error"), debug: log("log") });

  var storage = Object.freeze({
    get: function (key) { var v = call("storageGet", { key: String(key) }); return v === null ? undefined : v; },
    set: function (key, value) { call("storageSet", { key: String(key), value: value === undefined ? null : value }); },
  });

  // SNMP reads (connector.snmp): each resolves with [{ oid, type, value, hex? }] or rejects with why, in plain words
  function snmpRead(op) {
    return function (oids, options) {
      var o = options && typeof options === "object" ? options : {};
      return new Promise(function (resolve, reject) {
        var id = next++;
        try {
          call("snmp", {
            id: id, op: op, oids: oids,
            connection: Number.isInteger(o.connection) ? o.connection : undefined,
            timeout: o.timeout, retries: o.retries, nonRepeaters: o.nonRepeaters, maxRepetitions: o.maxRepetitions, limit: o.limit,
          });
          reads[id] = { resolve: resolve, reject: reject };
        } catch (e) { reject(e); }
      });
    };
  }
  var snmp = Object.freeze({ get: snmpRead("get"), next: snmpRead("next"), bulk: snmpRead("bulk"), walk: snmpRead("walk") });

  globalThis.__infopanel_start = function (configText) {
    var config = JSON.parse(configText);
    var connections = Object.freeze((config.connections || []).map(function (c) { return Object.freeze(c); }));
    globalThis.connector = Object.freeze({
      connection: connections[0] || null,
      connections: connections,
      onCommand: function (name, handler) {
        if (typeof handler !== "function") throw new TypeError("onCommand needs a function");
        commands[String(name)] = handler;
      },
      emit: function (data) { call("emit", { data: data === undefined ? null : data }); },
      storage: storage,
      snmp: snmp,
    });
    delete globalThis.__infopanel_start;
  };

  function report(e) { try { console.error(e && e.stack ? e.stack : String(e)); } catch (x) {} }

  globalThis.__infopanel_dispatch = function (eventText) {
    var event = JSON.parse(eventText);
    if (event.type === "fetch") {
      var waiting = fetches[event.id];
      if (!waiting) return;
      delete fetches[event.id];
      if (event.error) waiting.reject(new Error(event.error));
      else waiting.resolve(new Response(event.response));
    } else if (event.type === "snmp") {
      var read = reads[event.id];
      if (!read) return;
      delete reads[event.id];
      if (event.error) read.reject(new Error(event.error));
      else read.resolve(event.values);
    } else if (event.type === "timer") {
      var t = timers[event.id];
      if (!t) return;
      if (!t.repeat) { delete timers[event.id]; call("timerDone", { id: event.id }); }
      try {
        var r = t.fn();
        if (r && typeof r.then === "function") r.then(null, report);
      } catch (e) { report(e); }
    } else if (event.type === "command") {
      var handler = commands[event.name];
      var answer = function (value, error) {
        call("commandReply", error == null ? { id: event.id, value: value === undefined ? null : value } : { id: event.id, error: String(error) });
      };
      if (!handler) return answer(null, "the connector doesn't handle " + event.name);
      Promise.resolve().then(function () { return handler(event.args || {}); }).then(
        function (value) { answer(value); },
        function (error) { answer(null, (error && error.message) || error); }
      );
    } else if (event.type === "socket") {
      var socket = sockets[event.id];
      if (!socket) return;
      var e = event.event;
      try {
        if (e.kind === "open") { socket.readyState = 1; if (socket.onopen) socket.onopen({ type: "open" }); }
        else if (e.kind === "message") {
          var data = e.base64 != null ? fromBase64(e.base64).buffer : e.text;
          if (socket.onmessage) socket.onmessage({ type: "message", data: data });
        } else if (e.kind === "error") { if (socket.onerror) socket.onerror({ type: "error", message: e.message }); }
        else if (e.kind === "close") {
          socket.readyState = 3;
          delete sockets[event.id];
          call("wsGone", { id: event.id });
          if (socket.onclose) socket.onclose({ type: "close", code: e.code || 1000 });
        }
      } catch (x) { report(x); }
    }
  };
})();
