// ==UserScript==
// @name         一键领种、弃种
// @namespace    方便用户一键领种、弃种
// @version      1.11.0
// @author       waibuzheng
// @description  努力支持多个站点一键领种、一键放弃本人没在做种的种子（慎用、测试可用）
// @license      MIT
// @icon         data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 64 64%27%3E%3Crect width=%2764%27 height=%2764%27 rx=%2714%27 fill=%27%23ff0081%27/%3E%3Cpath d=%27M32 14v24m0 0-10-10m10 10 10-10M18 48h28%27 stroke=%27%23fff%27 stroke-width=%275%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27 fill=%27none%27/%3E%3C/svg%3E
// @source       https://github.com/782042369/led-torrent.git
// @match        *://*/userdetails.php*
// @match        *://*/claim.php*
// @match        *://pterclub.net/getusertorrentlist.php*
// @match        *://pterclub.com/getusertorrentlist.php*
// @grant        GM_addValueChangeListener
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_removeValueChangeListener
// @grant        GM_setValue
// ==/UserScript==

(function () {
  'use strict';

  const API_PATHS = {
AJAX: "/ajax.php",
USER_TORRENT_LIST_AJAX: "/getusertorrentlistajax.php",
CLAIM_HISTORY: "/claim.php",
PTER_USER_TORRENT_LIST: "/getusertorrentlist.php",
SSD_ADOPT: "/adopt.php"
  };
  const SITE_DOMAINS = {
    PTER: ["pterclub.net", "pterclub.com"],
    SPRING_SUNDAY: "springsunday.net"
  };
  const SPEED_PROFILES = {
    safe: {
      id: "safe",
      label: "稳健",
      maxConcurrency: 2,
      delayRangeMs: [650, 1350],
      pauseEveryRange: [15, 25],
      pauseDurationRangeMs: [2e3, 3500]
    },
    balanced: {
      id: "balanced",
      label: "均衡",
      maxConcurrency: 3,
      delayRangeMs: [260, 620],
      pauseEveryRange: [20, 30],
      pauseDurationRangeMs: [1200, 2200]
    },
    fast: {
      id: "fast",
      label: "极速",
      maxConcurrency: 5,
      delayRangeMs: [120, 320],
      pauseEveryRange: [30, 45],
      pauseDurationRangeMs: [800, 1500]
    }
  };
  const DEFAULTS = {
    REQUEST_TIMEOUT_MS: 3e4,
    MAX_CONCURRENCY: 3,
    REQUESTS_PER_MINUTE: 135,
    DEFAULT_SPEED_MODE: "balanced",
    BACKOFF_MULTIPLIER: 1.8,
    MAX_DELAY_MULTIPLIER: 4,
    RECOVERY_STEP: 0.85,
    RECOVERY_SUCCESS_STREAK: 16,
    DEFAULT_COOLDOWN_RANGE_MS: [4e3, 8e3],
    MAX_COOLDOWN_MS: 15e3,
    FAILURE_STREAK_THRESHOLD: 2,
    MAX_PAGES: 200,
    GET_RETRIES: 2,
    RETRY_BASE_DELAY_MS: 500,
    MAX_RETRY_DELAY_MS: 1e4
  };
  class HttpError extends Error {
    status;
    statusText;
    url;
    bodyPreview;
    retryAfterMs;
    constructor(status, statusText, url, bodyPreview, retryAfterMs) {
      const statusLabel = statusText ? `${status} ${statusText}` : `${status}`;
      super(`HTTP ${statusLabel} (${url})`);
      this.name = "HttpError";
      this.status = status;
      this.statusText = statusText;
      this.url = url;
      this.bodyPreview = bodyPreview;
      this.retryAfterMs = retryAfterMs;
    }
  }
  class TimeoutError extends Error {
    url;
    timeoutMs;
    constructor(url, timeoutMs) {
      super(`Request timeout after ${timeoutMs}ms (${url})`);
      this.name = "TimeoutError";
      this.url = url;
      this.timeoutMs = timeoutMs;
    }
  }
  class ParseError extends Error {
    url;
    cause;
    constructor(url, cause, message) {
      super(message ?? `Failed to parse response (${url})`);
      this.name = "ParseError";
      this.url = url;
      this.cause = cause;
    }
  }
  function isAbortError(error) {
    if (error instanceof Error) {
      return error.name === "AbortError";
    }
    if (typeof DOMException !== "undefined" && error instanceof DOMException) {
      return error.name === "AbortError";
    }
    return false;
  }
  function getErrorMessage(error, fallback = "未知错误") {
    if (error instanceof Error && error.message.trim().length > 0) {
      return error.message;
    }
    if (typeof error === "string" && error.trim().length > 0) {
      return error;
    }
    return fallback;
  }
  const BODY_PREVIEW_MAX_LENGTH = 200;
  const ABSOLUTE_SCHEME_RE = /^[a-z][a-z\d+\-.]*:/i;
  const RETRY_AFTER_SECONDS_RE = /^\d+(?:\.\d+)?$/;
  function getBaseOrigin() {
    const origin = globalThis.location?.origin;
    if (origin && origin !== "null") {
      return origin;
    }
    return "http://localhost";
  }
  function createAbortError$1(reason) {
    if (typeof DOMException !== "undefined" && reason instanceof DOMException && reason.name === "AbortError") {
      return reason;
    }
    const message = reason instanceof Error && reason.message ? reason.message : typeof reason === "string" && reason ? reason : "The operation was aborted.";
    return new DOMException(message, "AbortError");
  }
  function buildURL(url, params) {
    const baseOrigin = getBaseOrigin();
    const isAbsolute = ABSOLUTE_SCHEME_RE.test(url) || url.startsWith("//");
    const parsed = new URL(url, baseOrigin);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== void 0 && value !== null) {
          parsed.searchParams.append(key, String(value));
        }
      }
    }
    return isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  function assertSameOriginUrl(url) {
    const trimmed = url.trim();
    if (!trimmed) {
      throw new Error("Invalid URL: URL must not be empty");
    }
    if (trimmed.startsWith("//")) {
      throw new Error(`Protocol-relative URL is not allowed: ${trimmed}`);
    }
    if (ABSOLUTE_SCHEME_RE.test(trimmed)) {
      const scheme = trimmed.slice(0, trimmed.indexOf(":") + 1).toLowerCase();
      if (scheme !== "http:" && scheme !== "https:") {
        throw new Error(`Disallowed URL protocol: ${trimmed}`);
      }
    }
    const baseOrigin = getBaseOrigin();
    let parsed;
    try {
      parsed = new URL(trimmed, baseOrigin);
    } catch {
      throw new Error(`Invalid URL: ${trimmed}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Disallowed URL protocol: ${trimmed}`);
    }
    if (parsed.origin !== baseOrigin) {
      throw new Error(`Cross-origin URL is not allowed: ${trimmed}`);
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  function parseRetryAfterMs(headerValue) {
    if (!headerValue) {
      return null;
    }
    const trimmed = headerValue.trim();
    if (!trimmed) {
      return null;
    }
    if (RETRY_AFTER_SECONDS_RE.test(trimmed)) {
      const seconds = Number(trimmed);
      return Number.isFinite(seconds) ? Math.min(Math.max(0, seconds * 1e3), DEFAULTS.MAX_RETRY_DELAY_MS) : null;
    }
    const timestamp = Date.parse(trimmed);
    if (!Number.isNaN(timestamp)) {
      return Math.min(Math.max(0, timestamp - Date.now()), DEFAULTS.MAX_RETRY_DELAY_MS);
    }
    return null;
  }
  function computeRetryDelayMs(attempt, baseDelayMs, retryAfterHeader) {
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
    if (retryAfterMs !== null) {
      return retryAfterMs;
    }
    const exponential = Math.min(baseDelayMs * 2 ** attempt, DEFAULTS.MAX_RETRY_DELAY_MS);
    const jitter = Math.random() * Math.min(exponential * 0.25, 500);
    return Math.min(exponential + jitter, DEFAULTS.MAX_RETRY_DELAY_MS);
  }
  function abortableDelay(ms, signal) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError$1(signal.reason));
    }
    return new Promise((resolve, reject) => {
      let timer;
      const onAbort = () => {
        if (timer !== void 0) {
          clearTimeout(timer);
        }
        reject(createAbortError$1(signal?.reason));
      };
      timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  function isRetryableError(error) {
    if (isAbortError(error) || error instanceof ParseError) {
      return false;
    }
    if (error instanceof TimeoutError) {
      return true;
    }
    if (error instanceof HttpError) {
      return error.status === 429 || error.status >= 500;
    }
    return true;
  }
  async function executeRequestAttempt(requestUrl, init, timeoutMs, responseType, externalSignal, onRetryAfter) {
    if (externalSignal?.aborted) {
      throw createAbortError$1(externalSignal.reason);
    }
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => {
      controller.abort(createAbortError$1(externalSignal?.reason));
    };
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new TimeoutError(requestUrl, timeoutMs));
    }, timeoutMs);
    try {
      const response = await fetch(requestUrl, {
        ...init,
        signal: controller.signal
      });
      if (!response.ok) {
        const retryAfterHeader = response.headers.get("retry-after");
        onRetryAfter(retryAfterHeader);
        const retryAfterMs = parseRetryAfterMs(retryAfterHeader) ?? void 0;
        let bodyPreview;
        try {
          const raw = await response.text();
          if (raw) {
            bodyPreview = raw.slice(0, BODY_PREVIEW_MAX_LENGTH);
          }
        } catch {
          bodyPreview = void 0;
        }
        throw new HttpError(response.status, response.statusText, requestUrl, bodyPreview, retryAfterMs);
      }
      if (responseType === "text") {
        return { data: await response.text() };
      }
      const rawText = await response.text();
      if (!rawText.trim()) {
        throw new ParseError(requestUrl, void 0, `Empty JSON response (${requestUrl})`);
      }
      try {
        return { data: JSON.parse(rawText) };
      } catch (cause) {
        throw new ParseError(requestUrl, cause, `Invalid JSON response (${requestUrl})`);
      }
    } catch (error) {
      if (timedOut) {
        throw new TimeoutError(requestUrl, timeoutMs);
      }
      if (externalSignal?.aborted || isAbortError(error)) {
        throw createAbortError$1(externalSignal?.reason ?? error);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
  async function request(url, options = {}) {
    const {
      method = "GET",
      headers = {},
      body,
      params,
      timeout = DEFAULTS.REQUEST_TIMEOUT_MS,
      responseType = "json",
      signal,
      credentials = "same-origin",
      retryDelayMs = DEFAULTS.RETRY_BASE_DELAY_MS
    } = options;
    const maxRetries = Math.max(
      0,
      options.retries ?? (method === "GET" ? DEFAULTS.GET_RETRIES : 0)
    );
    const requestUrl = params ? buildURL(url, params) : url;
    const init = {
      method,
      headers,
      body,
      credentials
    };
    let attempt = 0;
    while (true) {
      let retryAfterHeader = null;
      try {
        const result = await executeRequestAttempt(
          requestUrl,
          init,
          timeout,
          responseType,
          signal,
          (headerValue) => {
            retryAfterHeader = headerValue;
          }
        );
        return result.data;
      } catch (error) {
        if (attempt >= maxRetries || !isRetryableError(error) || signal?.aborted) {
          throw error;
        }
        const delay = computeRetryDelayMs(attempt, retryDelayMs, retryAfterHeader);
        attempt++;
        await abortableDelay(delay, signal);
      }
    }
  }
  const AJAX_HEADERS = {
    "X-Requested-With": "XMLHttpRequest"
  };
  function parsePterClaimResponse(rawText) {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return { ok: true, message: "领取成功" };
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "boolean") {
        return { ok: parsed, message: parsed ? "领取成功" : "领取失败" };
      }
      if (typeof parsed === "object" && parsed !== null) {
        const record = parsed;
        if ("ret" in record) {
          const ok = Number(record.ret) === 0;
          const msg = typeof record.msg === "string" && record.msg.trim() ? record.msg.trim() : ok ? "领取成功" : "领取失败";
          return { ok, message: msg };
        }
        if (typeof record.success === "boolean") {
          const msg = typeof record.msg === "string" && record.msg.trim() ? record.msg.trim() : typeof record.message === "string" && record.message.trim() ? record.message.trim() : record.success ? "领取成功" : "领取失败";
          return { ok: record.success, message: msg };
        }
        if (typeof record.msg === "string" && record.msg.trim()) {
          return { ok: true, message: record.msg.trim() };
        }
        return { ok: true, message: "领取成功" };
      }
      if (typeof parsed === "string") {
        return { ok: parsed.length > 0, message: parsed || "领取失败" };
      }
      if (typeof parsed === "number") {
        const ok = parsed !== 0;
        return { ok, message: ok ? "领取成功" : "领取失败" };
      }
    } catch {
    }
    const lower = trimmed.toLowerCase();
    if (lower === "false" || lower === "0") {
      return { ok: false, message: "领取失败" };
    }
    return { ok: true, message: trimmed.slice(0, 120) };
  }
  function addNPHPClaim(torrentId, signal) {
    const body = new FormData();
    body.append("action", "addClaim");
    body.append("params[torrent_id]", torrentId);
    return request(API_PATHS.AJAX, {
      method: "POST",
      headers: AJAX_HEADERS,
      body,
      responseType: "json",
      signal
    });
  }
  function removeNPHPClaim(claimId, signal) {
    const body = new FormData();
    body.append("action", "removeClaim");
    body.append("params[id]", claimId);
    return request(API_PATHS.AJAX, {
      method: "POST",
      headers: AJAX_HEADERS,
      body,
      responseType: "json",
      signal
    });
  }
  function getNPHPUsertorrentlistajax(params, signal) {
    return request(API_PATHS.USER_TORRENT_LIST_AJAX, {
      method: "GET",
      headers: AJAX_HEADERS,
      params,
      responseType: "text",
      signal
    });
  }
  function getNPHPUsertorrentHistory(params, signal) {
    return request(API_PATHS.CLAIM_HISTORY, {
      method: "GET",
      params,
      responseType: "text",
      signal
    });
  }
  function getNPHPPterUsertorrentlistajax(params, signal) {
    return request(API_PATHS.PTER_USER_TORRENT_LIST, {
      method: "GET",
      headers: AJAX_HEADERS,
      params: {
        do_ajax: params.do_ajax ?? 1,
        userid: params.userid,
        type: params.type,
        ...params.page && params.page > 0 ? { page: params.page } : {}
      },
      responseType: "text",
      signal
    });
  }
  async function claimPterTorrent(claimUrl, signal) {
    const safeUrl = assertSameOriginUrl(claimUrl);
    const rawText = await request(safeUrl, {
      method: "POST",
      headers: AJAX_HEADERS,
      responseType: "text",
      signal
    });
    return parsePterClaimResponse(rawText);
  }
  function claimSSDTorrent(torrentId, signal) {
    const body = new FormData();
    body.append("action", "add");
    body.append("id", torrentId);
    return request(API_PATHS.SSD_ADOPT, {
      method: "POST",
      headers: AJAX_HEADERS,
      body,
      responseType: "json",
      signal
    });
  }
  const QUEUE_COMPACT_THRESHOLD = 64;
  const MIN_THROTTLE_COOLDOWN_MS = 1e3;
  const THROTTLE_HTTP_STATUSES = new Set([403, 429, 503]);
  function assertValidRange(name, range, minAllowed) {
    const [min, max] = range;
    if (typeof min !== "number" || typeof max !== "number" || !Number.isFinite(min) || !Number.isFinite(max) || min < minAllowed || max < min) {
      throw new RangeError(`${name} must be finite [min, max] with ${minAllowed} <= min <= max, got [${min}, ${max}]`);
    }
    return [min, max];
  }
  function sampleTriangular(min, max, random) {
    if (min === max) {
      return min;
    }
    const u = (random() + random()) / 2;
    const clamped = Math.min(1, Math.max(0, u));
    return min + (max - min) * clamped;
  }
  function sampleInt(min, max, random) {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (high <= low) {
      return low;
    }
    const clamped = Math.min(0.999999, Math.max(0, random()));
    return low + Math.floor(clamped * (high - low + 1));
  }
  function createAbortError(reason) {
    if (typeof DOMException !== "undefined" && reason instanceof DOMException && reason.name === "AbortError") {
      return reason;
    }
    const message = reason instanceof Error && reason.message ? reason.message : typeof reason === "string" && reason ? reason : "The operation was aborted.";
    return new DOMException(message, "AbortError");
  }
  class ConcurrentPool {
    maxConcurrency;
    runningCount = 0;
    pendingCount = 0;
    queue = [];
    queueHead = 0;
    idleResolvers = [];
    constructor(maxConcurrency) {
      if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
        throw new RangeError(`maxConcurrency must be a finite integer >= 1, got ${maxConcurrency}`);
      }
      this.maxConcurrency = maxConcurrency;
    }
add(task, signal) {
      if (signal?.aborted) {
        return Promise.reject(createAbortError(signal.reason));
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        let onAbort = () => {
        };
        const cleanupAbort = () => {
          signal?.removeEventListener("abort", onAbort);
        };
        const entry = {
          cancelled: false,
          run: async () => {
            cleanupAbort();
            if (entry.cancelled || settled) {
              return;
            }
            try {
              const result = await task();
              if (!settled) {
                settled = true;
                resolve(result);
              }
            } catch (error) {
              if (!settled) {
                settled = true;
                reject(error);
              }
            }
          },
          cancel: (reason) => {
            if (entry.cancelled || settled) {
              return;
            }
            entry.cancelled = true;
            settled = true;
            this.pendingCount--;
            cleanupAbort();
            reject(createAbortError(reason));
            this.notifyIfIdle();
          }
        };
        onAbort = () => {
          entry.cancel(signal?.reason);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        this.queue.push(entry);
        this.pendingCount++;
        this.runNext();
      });
    }
clear(reason) {
      while (this.queueHead < this.queue.length) {
        const entry = this.queue[this.queueHead];
        this.queue[this.queueHead] = void 0;
        this.queueHead++;
        if (entry && !entry.cancelled) {
          entry.cancel(reason);
        }
      }
      this.queue = [];
      this.queueHead = 0;
      this.notifyIfIdle();
    }
waitAll() {
      if (this.runningCount === 0 && this.pendingCount === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        this.idleResolvers.push(resolve);
      });
    }
    runNext() {
      while (this.runningCount < this.maxConcurrency && this.queueHead < this.queue.length) {
        const entry = this.queue[this.queueHead];
        this.queue[this.queueHead] = void 0;
        this.queueHead++;
        this.compactQueueIfNeeded();
        if (!entry || entry.cancelled) {
          continue;
        }
        this.pendingCount--;
        this.runningCount++;
        void entry.run().finally(() => {
          this.runningCount--;
          this.runNext();
          this.notifyIfIdle();
        });
      }
    }
    compactQueueIfNeeded() {
      if (this.queueHead > QUEUE_COMPACT_THRESHOLD && this.queueHead * 2 >= this.queue.length) {
        this.queue = this.queue.slice(this.queueHead);
        this.queueHead = 0;
      }
    }
    notifyIfIdle() {
      if (this.runningCount === 0 && this.pendingCount === 0 && this.idleResolvers.length > 0) {
        const resolvers = this.idleResolvers;
        this.idleResolvers = [];
        for (const resolve of resolvers) {
          resolve();
        }
      }
    }
  }
  class RateLimiter {
    minInterval;
    delayRangeMs;
    pauseEveryRange;
    pauseDurationRangeMs;
    random;
    nextAvailableTime = 0;
    cooldownUntil = 0;
    delayMultiplier = 1;
    requestCount = 0;
    nextPauseAt = Number.POSITIVE_INFINITY;
    constructor(requestsPerMinute, options = {}) {
      if (typeof requestsPerMinute !== "number" || !Number.isFinite(requestsPerMinute) || requestsPerMinute <= 0) {
        throw new RangeError(`requestsPerMinute must be a finite number > 0, got ${requestsPerMinute}`);
      }
      this.minInterval = 6e4 / requestsPerMinute;
      this.random = options.random ?? Math.random;
      if (options.delayRangeMs) {
        this.delayRangeMs = assertValidRange("delayRangeMs", options.delayRangeMs, 0);
      }
      if (options.pauseEveryRange) {
        this.pauseEveryRange = assertValidRange("pauseEveryRange", options.pauseEveryRange, 1);
      }
      if (options.pauseDurationRangeMs) {
        this.pauseDurationRangeMs = assertValidRange("pauseDurationRangeMs", options.pauseDurationRangeMs, 0);
      }
      this.scheduleNextPause();
    }
async wait(signal) {
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }
      const now = performance.now();
      const baseStart = Math.max(now, this.nextAvailableTime, this.cooldownUntil);
      const baseStep = this.sampleStepDelay() * this.delayMultiplier;
      this.requestCount++;
      let extraPause = 0;
      if (this.pauseDurationRangeMs && this.requestCount >= this.nextPauseAt) {
        extraPause = sampleTriangular(this.pauseDurationRangeMs[0], this.pauseDurationRangeMs[1], this.random);
        this.scheduleNextPause();
      }
      this.nextAvailableTime = baseStart + baseStep + extraPause;
      const waitTime = baseStart - now;
      if (waitTime <= 0) {
        return;
      }
      await new Promise((resolve, reject) => {
        let timer;
        const onAbort = () => {
          if (timer !== void 0) {
            clearTimeout(timer);
          }
          reject(createAbortError(signal?.reason));
        };
        timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, waitTime);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
penalize(cooldownMs = 0) {
      const safeCooldown = Number.isFinite(cooldownMs) ? Math.max(0, cooldownMs) : 0;
      this.delayMultiplier = Math.min(
        DEFAULTS.MAX_DELAY_MULTIPLIER,
        Math.round(this.delayMultiplier * DEFAULTS.BACKOFF_MULTIPLIER * 100) / 100
      );
      if (safeCooldown > 0) {
        const target = performance.now() + safeCooldown;
        if (target > this.cooldownUntil) {
          this.cooldownUntil = target;
        }
        if (target > this.nextAvailableTime) {
          this.nextAvailableTime = target;
        }
      }
      return {
        multiplier: this.delayMultiplier,
        cooldownMs: safeCooldown
      };
    }
reward() {
      if (this.delayMultiplier <= 1) {
        return false;
      }
      const next = this.delayMultiplier * DEFAULTS.RECOVERY_STEP;
      this.delayMultiplier = next <= 1.05 ? 1 : Math.round(next * 100) / 100;
      return true;
    }
getDelayMultiplier() {
      return this.delayMultiplier;
    }
reset() {
      this.nextAvailableTime = 0;
      this.cooldownUntil = 0;
      this.delayMultiplier = 1;
      this.requestCount = 0;
      this.scheduleNextPause();
    }
    sampleStepDelay() {
      if (!this.delayRangeMs) {
        return this.minInterval;
      }
      return sampleTriangular(this.delayRangeMs[0], this.delayRangeMs[1], this.random);
    }
    scheduleNextPause() {
      if (!this.pauseEveryRange || !this.pauseDurationRangeMs) {
        this.nextPauseAt = Number.POSITIVE_INFINITY;
        return;
      }
      this.nextPauseAt = this.requestCount + sampleInt(this.pauseEveryRange[0], this.pauseEveryRange[1], this.random);
    }
  }
  function getThrottleReason(error, consecutiveFailures) {
    if (error instanceof HttpError && THROTTLE_HTTP_STATUSES.has(error.status)) {
      return `HTTP ${error.status}`;
    }
    if (error instanceof TimeoutError) {
      return "请求超时";
    }
    if (consecutiveFailures >= DEFAULTS.FAILURE_STREAK_THRESHOLD) {
      return `连续失败 ${consecutiveFailures} 次`;
    }
    return null;
  }
  class BatchTaskExecutor {
    pool;
    limiter;
    defaultAdaptive;
    constructor(maxConcurrency = DEFAULTS.MAX_CONCURRENCY, requestsPerMinute = DEFAULTS.REQUESTS_PER_MINUTE, rateLimiterOptions, defaultAdaptive = false) {
      this.pool = new ConcurrentPool(maxConcurrency);
      this.limiter = new RateLimiter(requestsPerMinute, rateLimiterOptions);
      this.defaultAdaptive = defaultAdaptive;
    }
static fromProfile(profile, options = {}) {
      const avgDelayMs = (profile.delayRangeMs[0] + profile.delayRangeMs[1]) / 2;
      const equivalentRpm = avgDelayMs > 0 ? 6e4 / avgDelayMs : DEFAULTS.REQUESTS_PER_MINUTE;
      return new BatchTaskExecutor(
        profile.maxConcurrency,
        equivalentRpm,
        {
          delayRangeMs: profile.delayRangeMs,
          pauseEveryRange: profile.pauseEveryRange,
          pauseDurationRangeMs: profile.pauseDurationRangeMs,
          random: options.random
        },
        options.adaptive ?? true
      );
    }
async executeAll(tasks, options = {}) {
      const {
        signal,
        onProgress,
        adaptive = this.defaultAdaptive,
        cooldownRangeMs = DEFAULTS.DEFAULT_COOLDOWN_RANGE_MS,
        random = Math.random,
        onThrottle,
        onRecover
      } = options;
      const total = tasks.length;
      if (total === 0) {
        return {
          results: [],
          completed: 0,
          total: 0,
          aborted: Boolean(signal?.aborted)
        };
      }
      const results = Array.from({ length: total });
      let completed = 0;
      let aborted = Boolean(signal?.aborted);
      let consecutiveFailures = 0;
      let consecutiveSuccesses = 0;
      const notifyProgress = () => {
        if (!onProgress) {
          return;
        }
        try {
          onProgress(completed, total);
        } catch {
        }
      };
      const safeNotify = (callback) => {
        try {
          callback();
        } catch {
        }
      };
      const promises = tasks.map(
        (task, index) => this.pool.add(async () => {
          if (signal?.aborted) {
            aborted = true;
            throw createAbortError(signal.reason);
          }
          await this.limiter.wait(signal);
          if (signal?.aborted) {
            aborted = true;
            throw createAbortError(signal.reason);
          }
          return task();
        }, signal).then(
          (value) => {
            results[index] = { status: "fulfilled", value };
            completed++;
            if (adaptive) {
              consecutiveFailures = 0;
              consecutiveSuccesses++;
              if (consecutiveSuccesses >= DEFAULTS.RECOVERY_SUCCESS_STREAK) {
                consecutiveSuccesses = 0;
                if (this.limiter.reward() && onRecover) {
                  const multiplier = this.limiter.getDelayMultiplier();
                  safeNotify(() => onRecover({ multiplier }));
                }
              }
            }
            notifyProgress();
          },
          (reason) => {
            if (signal?.aborted || isAbortError(reason)) {
              aborted = true;
            } else if (adaptive) {
              consecutiveSuccesses = 0;
              consecutiveFailures++;
              const throttleReason = getThrottleReason(reason, consecutiveFailures);
              if (throttleReason) {
                consecutiveFailures = 0;
                const cooldownMs = reason instanceof HttpError && reason.retryAfterMs !== void 0 ? Math.min(DEFAULTS.MAX_COOLDOWN_MS, Math.max(MIN_THROTTLE_COOLDOWN_MS, reason.retryAfterMs)) : Math.round(sampleTriangular(cooldownRangeMs[0], cooldownRangeMs[1], random));
                const penalized = this.limiter.penalize(cooldownMs);
                if (onThrottle) {
                  safeNotify(() => onThrottle({
                    reason: throttleReason,
                    cooldownMs: penalized.cooldownMs,
                    multiplier: penalized.multiplier
                  }));
                }
              }
            }
            results[index] = { status: "rejected", reason };
            completed++;
            notifyProgress();
          }
        )
      );
      await Promise.all(promises);
      return {
        results,
        completed,
        total,
        aborted
      };
    }
async waitAll() {
      await this.pool.waitAll();
    }
  }
  function throwIfAborted(signal) {
    if (!signal?.aborted) {
      return;
    }
    const reason = signal.reason;
    if (typeof DOMException !== "undefined" && reason instanceof DOMException && reason.name === "AbortError") {
      throw reason;
    }
    const message = reason instanceof Error && reason.message ? reason.message : typeof reason === "string" && reason ? reason : "The operation was aborted.";
    throw new DOMException(message, "AbortError");
  }
  class BaseSiteAdapter {
async loadUserTorrents(userid, options) {
      const signal = options?.signal;
      const maxPages = Math.max(1, Math.floor(options?.maxPages ?? DEFAULTS.MAX_PAGES));
      const claimableSet = new Set();
      const claimedSet = new Set();
      const parser = new DOMParser();
      let page = 0;
      let pagesLoaded = 0;
      let hasMore = true;
      while (hasMore && pagesLoaded < maxPages) {
        throwIfAborted(signal);
        options?.onPageProgress?.(page + 1);
        const html = await this.fetchPageData(page, userid, signal);
        throwIfAborted(signal);
        const doc = parser.parseFromString(html, "text/html");
        this.parsePageData(doc, claimableSet, claimedSet);
        pagesLoaded++;
        hasMore = this.hasNextPage(doc, page + 1, userid);
        page++;
      }
      return {
        claimableIds: Array.from(claimableSet),
        claimedIds: Array.from(claimedSet),
        pagesLoaded
      };
    }
async executeBatch(ids, ui, executeOne, options) {
      const stats = {};
      const signal = options?.signal;
      if (ids.length === 0) {
        ui.addMessage("没有需要操作的种子", "info");
        ui.flush();
        return {
          stats,
          total: 0,
          completed: 0,
          aborted: Boolean(signal?.aborted)
        };
      }
      const hasCustomLimits = options?.speedMode === void 0 && (options?.maxConcurrency !== void 0 || options?.requestsPerMinute !== void 0);
      const executor = hasCustomLimits ? new BatchTaskExecutor(
        options?.maxConcurrency ?? DEFAULTS.MAX_CONCURRENCY,
        options?.requestsPerMinute ?? DEFAULTS.REQUESTS_PER_MINUTE,
        void 0,
        options?.adaptive ?? false
      ) : BatchTaskExecutor.fromProfile(
        SPEED_PROFILES[options?.speedMode ?? DEFAULTS.DEFAULT_SPEED_MODE],
        { adaptive: options?.adaptive ?? true }
      );
      const startedAt = performance.now();
      const tasks = ids.map((id) => () => executeOne(id, signal));
      const batchResult = await executor.executeAll(tasks, {
        signal,
        onProgress: (current, total) => {
          let etaSeconds;
          if (current >= 3 && current < total) {
            const elapsedSec = (performance.now() - startedAt) / 1e3;
            if (elapsedSec > 0) {
              etaSeconds = elapsedSec / current * (total - current);
            }
          }
          ui.updateProgress(current, total, void 0, etaSeconds);
        },
        onThrottle: ({ reason, cooldownMs, multiplier }) => {
          const seconds = Math.max(1, Math.round(cooldownMs / 1e3));
          ui.addMessage(
            `检测到 ${reason}，已自动降速（×${multiplier}）并冷却 ${seconds} 秒`,
            "warning"
          );
          ui.flush();
        },
        onRecover: ({ multiplier }) => {
          const suffix = multiplier <= 1 ? "已恢复至目标节奏" : `当前倍率 ×${multiplier}`;
          ui.addMessage(`站点响应恢复正常，${suffix}`, "info");
          ui.flush();
        }
      });
      for (const result of batchResult.results) {
        if (result.status === "fulfilled") {
          const message = result.value;
          stats[message] = (stats[message] ?? 0) + 1;
        } else if (!isAbortError(result.reason)) {
          stats["操作失败"] = (stats["操作失败"] ?? 0) + 1;
          ui.addMessage(`操作失败：${getErrorMessage(result.reason)}`, "warning");
        }
      }
      ui.showStats(stats);
      ui.flush();
      return {
        stats,
        total: batchResult.total,
        completed: batchResult.completed,
        aborted: batchResult.aborted
      };
    }
async handleLedTorrent(ids, ui, options) {
      return this.executeBatch(
        ids,
        ui,
        (id, signal) => this.claimOneTorrent(id, signal),
        options
      );
    }
  }
  class DOMHelper {
static getAttr(element, attrName, defaultValue = "") {
      return element.getAttribute(attrName) ?? defaultValue;
    }
static textContains(element, searchText) {
      return element.textContent?.includes(searchText) ?? false;
    }
static isVisible(element) {
      if (element.hasAttribute("hidden") || Boolean(element.hidden)) {
        return false;
      }
      if (element.classList.contains("hidden")) {
        return false;
      }
      const style = element.style;
      return style?.display !== "none";
    }
  }
  function getFallbackOrigin$1() {
    const origin = globalThis.location?.origin;
    if (origin && origin !== "null") {
      return origin;
    }
    return "http://localhost";
  }
  function getvl(name, search = globalThis.location?.search ?? "") {
    return new URLSearchParams(search).get(name) ?? "";
  }
  function isValidNumericId(id) {
    return /^\d+$/.test(id);
  }
  function hasNextPageLink(doc, expectedParams, pathnameIncludes) {
    const entries = Object.entries(expectedParams);
    if (entries.length === 0) {
      return false;
    }
    const baseOrigin = getFallbackOrigin$1();
    const links = Array.from(doc.querySelectorAll("a[href]"));
    for (const link of links) {
      const href = link.getAttribute("href");
      if (!href) {
        continue;
      }
      let parsed;
      try {
        parsed = new URL(href, baseOrigin);
      } catch {
        continue;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        continue;
      }
      if (pathnameIncludes && !parsed.pathname.includes(pathnameIncludes)) {
        continue;
      }
      const matched = entries.every(
        ([key, value]) => parsed.searchParams.get(key) === String(value)
      );
      if (matched) {
        return true;
      }
    }
    return false;
  }
  const UNSET_SENTINEL = "__LED_TORRENT_UNSET__";
  function getGMGlobal() {
    return globalThis;
  }
  function resolveGMGetValue() {
    if (typeof GM_getValue === "function") {
      return GM_getValue;
    }
    const candidate = getGMGlobal().GM_getValue;
    return typeof candidate === "function" ? candidate : void 0;
  }
  function resolveGMSetValue() {
    if (typeof GM_setValue === "function") {
      return GM_setValue;
    }
    const candidate = getGMGlobal().GM_setValue;
    return typeof candidate === "function" ? candidate : void 0;
  }
  function resolveGMAddListener() {
    if (typeof GM_addValueChangeListener === "function") {
      return GM_addValueChangeListener;
    }
    const candidate = getGMGlobal().GM_addValueChangeListener;
    return typeof candidate === "function" ? candidate : void 0;
  }
  function resolveGMRemoveListener() {
    if (typeof GM_removeValueChangeListener === "function") {
      return GM_removeValueChangeListener;
    }
    const candidate = getGMGlobal().GM_removeValueChangeListener;
    return typeof candidate === "function" ? candidate : void 0;
  }
  function resolveGMRegisterMenu() {
    if (typeof GM_registerMenuCommand === "function") {
      return GM_registerMenuCommand;
    }
    const candidate = getGMGlobal().GM_registerMenuCommand;
    return typeof candidate === "function" ? candidate : void 0;
  }
  function readLocalStorage(key) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (raw === null || raw === void 0) {
        return { found: false };
      }
      try {
        return { found: true, value: JSON.parse(raw) };
      } catch {
        return { found: true, value: raw };
      }
    } catch {
      return { found: false };
    }
  }
  function getPersistedValue(key, defaultValue) {
    try {
      const gmGet = resolveGMGetValue();
      if (gmGet) {
        const value = gmGet(key, UNSET_SENTINEL);
        if (value !== UNSET_SENTINEL && value !== void 0) {
          return value;
        }
      }
    } catch {
    }
    const local = readLocalStorage(key);
    return local.found && local.value !== void 0 ? local.value : defaultValue;
  }
  function setPersistedValue(key, value) {
    try {
      const gmSet = resolveGMSetValue();
      if (gmSet) {
        gmSet(key, value);
        return;
      }
    } catch {
    }
    try {
      const serialized = typeof value === "string" ? value : JSON.stringify(value);
      globalThis.localStorage?.setItem(key, serialized);
    } catch {
    }
  }
  function watchPersistedValue(key, listener) {
    try {
      const addListener = resolveGMAddListener();
      if (!addListener) {
        return () => {
        };
      }
      const listenerId = addListener(key, (_name, _oldValue, newValue) => {
        if (newValue !== void 0) {
          listener(newValue);
        }
      });
      return () => {
        try {
          const removeListener = resolveGMRemoveListener();
          if (removeListener) {
            removeListener(listenerId);
          }
        } catch {
        }
      };
    } catch {
      return () => {
      };
    }
  }
  function registerMenuCommand(caption, onClick) {
    try {
      const register = resolveGMRegisterMenu();
      if (register) {
        register(caption, onClick);
      }
    } catch {
    }
  }
  function isAbandonButton(button) {
    const text = button.textContent?.trim() ?? "";
    return text.includes("弃") || text.includes("棄") || /remove|abandon/i.test(text);
  }
  function isClaimButton(button) {
    const text = button.textContent?.trim() ?? "";
    if (/remove|abandon/i.test(text)) {
      return false;
    }
    return text.includes("领") || text.includes("領") || /claim/i.test(text);
  }
  class CommonSiteAdapter extends BaseSiteAdapter {
    siteName = "通用站点";
    async fetchPageData(page, userid, signal) {
      return getNPHPUsertorrentlistajax({
        page,
        userid,
        type: "seeding"
      }, signal);
    }
    parsePageData(doc, claimableSet, claimedSet) {
      const tdList = Array.from(doc.querySelectorAll("td"));
      for (const td of tdList) {
        const buttons = td.querySelectorAll("button");
        if (buttons.length < 2) {
          continue;
        }
        const claimButton = buttons[0];
        const abandonButton = buttons[1];
        const torrentId = claimButton.getAttribute("data-torrent_id")?.trim() || abandonButton.getAttribute("data-torrent_id")?.trim() || "";
        if (!torrentId) {
          continue;
        }
        if (isClaimButton(claimButton) && !DOMHelper.isVisible(abandonButton)) {
          claimableSet.add(torrentId);
        }
        if (!DOMHelper.isVisible(claimButton) && isAbandonButton(abandonButton)) {
          claimedSet.add(torrentId);
        }
      }
    }
    hasNextPage(doc, nextPage) {
      return hasNextPageLink(doc, { page: nextPage }, "getusertorrentlistajax.php");
    }
    async claimOneTorrent(torrentId, signal) {
      const data = await addNPHPClaim(torrentId, signal);
      return data.msg || (data.ret === 0 ? "领取成功" : "领取失败");
    }
async loadAbandonCandidates(uid, seedingClaimedIds, options) {
      const signal = options?.signal;
      const maxPages = Math.max(1, Math.floor(options?.maxPages ?? DEFAULTS.MAX_PAGES));
      const abandonClaimIds = new Set();
      const parser = new DOMParser();
      let page = 0;
      let pagesLoaded = 0;
      let hasMore = true;
      while (hasMore && pagesLoaded < maxPages) {
        throwIfAborted(signal);
        options?.onPageProgress?.(page + 1);
        const html = await getNPHPUsertorrentHistory({ page, uid }, signal);
        throwIfAborted(signal);
        const doc = parser.parseFromString(html, "text/html");
        const tdList = Array.from(doc.querySelectorAll("#claim-table td"));
        for (const td of tdList) {
          const buttons = td.querySelectorAll("button");
          if (buttons.length < 2) {
            continue;
          }
          const claimButton = buttons[0];
          const abandonButton = buttons[1];
          const torrentId = abandonButton.getAttribute("data-torrent_id")?.trim() ?? "";
          const claimId = abandonButton.getAttribute("data-claim_id")?.trim() ?? "";
          if (!torrentId || !claimId) {
            continue;
          }
          if (!DOMHelper.isVisible(claimButton) && isAbandonButton(abandonButton) && !seedingClaimedIds.has(torrentId)) {
            abandonClaimIds.add(claimId);
          }
        }
        pagesLoaded++;
        hasMore = hasNextPageLink(doc, { uid, page: page + 1 });
        page++;
      }
      return Array.from(abandonClaimIds);
    }
async abandonTorrents(claimIds, ui, options) {
      return this.executeBatch(
        claimIds,
        ui,
        async (claimId, signal) => {
          const data = await removeNPHPClaim(claimId, signal);
          return data.msg || (data.ret === 0 ? "放弃成功" : "放弃失败");
        },
        options
      );
    }
  }
  const commonAdapter = new CommonSiteAdapter();
  class PterSiteAdapter extends BaseSiteAdapter {
    siteName = "猫站";
    async fetchPageData(page, userid, signal) {
      return getNPHPPterUsertorrentlistajax({
        userid,
        type: "seeding",
        do_ajax: 1,
        ...page > 0 ? { page } : {}
      }, signal);
    }
    parsePageData(doc, claimableSet, claimedSet) {
      const claimDoms = Array.from(doc.querySelectorAll(".claim-confirm"));
      for (const el of claimDoms) {
        const claimUrl = DOMHelper.getAttr(el, "data-url").trim();
        if (claimUrl) {
          claimableSet.add(claimUrl);
        }
      }
      const removeDoms = Array.from(doc.querySelectorAll(".remove-confirm"));
      for (const el of removeDoms) {
        const removeUrl = DOMHelper.getAttr(el, "data-url").trim();
        if (removeUrl) {
          claimedSet.add(removeUrl);
        }
      }
    }
    hasNextPage(doc, nextPage, userid) {
      return hasNextPageLink(doc, { userid, type: "seeding", page: nextPage });
    }
    async claimOneTorrent(claimUrl, signal) {
      const result = await claimPterTorrent(claimUrl, signal);
      return result.message;
    }
  }
  const pterAdapter = new PterSiteAdapter();
  const BTN_ID_PATTERN = /^btn(\d+)$/;
  function getFallbackOrigin() {
    const origin = globalThis.location?.origin;
    if (origin && origin !== "null") {
      return origin;
    }
    return "http://localhost";
  }
  function extractBtnTorrentId(el) {
    const rawId = DOMHelper.getAttr(el, "id").trim();
    const match = BTN_ID_PATTERN.exec(rawId);
    return match ? match[1] : "";
  }
  function extractClaimedTorrentId(el) {
    const fromBtnId = extractBtnTorrentId(el);
    if (fromBtnId) {
      return fromBtnId;
    }
    const fromDataId = DOMHelper.getAttr(el, "data-id").trim();
    if (isValidNumericId(fromDataId)) {
      return fromDataId;
    }
    const detailsLink = el.closest("tr")?.querySelector('a[href*="details.php"]');
    const href = detailsLink?.getAttribute("href");
    if (!href) {
      return "";
    }
    try {
      const parsed = new URL(href, getFallbackOrigin());
      const id = parsed.searchParams.get("id")?.trim() ?? "";
      return isValidNumericId(id) ? id : "";
    } catch {
      return "";
    }
  }
  class SpringSiteAdapter extends BaseSiteAdapter {
    siteName = "春天站";
    async fetchPageData(page, userid, signal) {
      return getNPHPUsertorrentlistajax({
        page,
        userid,
        type: "seeding"
      }, signal);
    }
    parsePageData(doc, claimableSet, claimedSet) {
      const claimDoms = Array.from(doc.querySelectorAll('.btn[id^="btn"]'));
      for (const el of claimDoms) {
        const id = extractBtnTorrentId(el);
        if (id && isValidNumericId(id)) {
          claimableSet.add(id);
        }
      }
      const nowrapDoms = Array.from(doc.querySelectorAll(".nowrap"));
      for (const el of nowrapDoms) {
        if (el.textContent?.trim() !== "已认领") {
          continue;
        }
        const id = extractClaimedTorrentId(el);
        if (id && isValidNumericId(id)) {
          claimedSet.add(id);
        }
      }
    }
    hasNextPage(doc, nextPage, userid) {
      return hasNextPageLink(doc, { userid, type: "seeding", page: nextPage });
    }
    async claimOneTorrent(id, signal) {
      const data = await claimSSDTorrent(id, signal);
      const msg = typeof data.msg === "string" ? data.msg.trim() : "";
      return msg || (data.ret === 0 ? "领取成功" : "领取失败");
    }
  }
  const springAdapter = new SpringSiteAdapter();
  const panelStyles = '@charset "UTF-8";@keyframes lt-slide-in{0%{opacity:0;transform:translate(-10px)}to{opacity:1;transform:translate(0)}}@keyframes lt-pulse{0%,to{opacity:1;transform:scale(1)}50%{opacity:.5;transform:scale(.85)}}@keyframes lt-top-bubbles{0%{background-position:5% 90%,10% 90%,10% 90%,15% 90%,25% 90%,25% 90%,40% 90%,55% 90%,70% 90%}50%{background-position:0% 80%,0% 20%,10% 40%,20% 0%,30% 30%,22% 50%,50% 50%,65% 20%,90% 30%}to{background-position:0% 70%,0% 10%,10% 30%,20% -10%,30% 20%,22% 40%,50% 40%,65% 10%,90% 20%;background-size:0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%}}@keyframes lt-bottom-bubbles{0%{background-position:10% -10%,30% 10%,55% -10%,70% -10%,85% -10%,70% -10%,70% 0%}50%{background-position:0% 80%,20% 80%,45% 60%,60% 100%,75% 70%,95% 60%,105% 0%}to{background-position:0% 90%,20% 90%,45% 70%,60% 110%,75% 80%,95% 70%,110% 10%;background-size:0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%,0% 0%}}:host{all:initial;position:fixed;top:80px;left:20px;z-index:2147483000;display:block;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,PingFang SC,Microsoft YaHei,sans-serif;font-size:13px;line-height:1.5;color:#f8fafc;color-scheme:dark;box-sizing:border-box}:host([hidden]){display:none}*,*:before,*:after{box-sizing:border-box}[hidden]{display:none!important}.lt-panel{display:flex;flex-direction:column;gap:8px;width:252px;max-width:calc(100vw - 32px);max-height:calc(100vh - 96px);padding:9px;overflow:hidden;background:#0f172aeb;border:1px solid rgba(148,163,184,.24);border-radius:14px;box-shadow:0 18px 40px #0206178c,0 2px 10px #02061759;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);color:#f8fafc;text-align:left;opacity:var(--lt-idle-opacity, 1);transition:opacity .25s ease}.lt-panel[data-hover-restore=true]:hover:not([data-preview-opacity=true]),.lt-panel[data-hover-restore=true]:focus-within:not([data-preview-opacity=true]),.lt-panel[data-confirming=true]{opacity:1}.lt-panel[data-size=mini]{width:224px;padding:8px;gap:6px}.lt-panel[data-size=normal]{width:288px;padding:11px;gap:9px}.lt-panel--collapsed{width:auto!important;max-width:calc(100vw - 32px);padding:4px 8px!important;gap:0!important;border-radius:999px}.lt-panel--collapsed .lt-title{max-width:84px;font-size:12px}.lt-panel--collapsed .lt-icon-btn:not([data-action=collapse]){display:none}.lt-panel--collapsed .lt-body{display:none}.lt-panel--collapsed[data-size=mini]{padding:4px 7px!important}.lt-panel--collapsed[data-size=mini] .lt-title{display:none}.lt-panel--collapsed[data-size=mini] .lt-title-group{flex:0 0 auto;gap:6px}.lt-header{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.lt-title-group{display:flex;align-items:center;gap:8px;min-width:0;flex:1}.lt-status-dot{flex:0 0 auto;width:8px;height:8px;border-radius:999px;background:#94a3b8;box-shadow:0 0 0 2px #94a3b833;transition:background-color .25s ease,box-shadow .25s ease}.lt-panel[data-status=loading] .lt-status-dot,.lt-panel[data-status=running] .lt-status-dot{background:#38bdf8;box-shadow:0 0 0 2px #38bdf847;animation:lt-pulse 1.4s ease-in-out infinite}.lt-panel[data-status=cancelling] .lt-status-dot,.lt-panel[data-status=cancelled] .lt-status-dot{background:#eab308;box-shadow:0 0 0 2px #eab30847}.lt-panel[data-status=cancelling] .lt-status-dot{animation:lt-pulse 1s ease-in-out infinite}.lt-panel[data-status=success] .lt-status-dot{background:#22c55e;box-shadow:0 0 0 2px #22c55e47}.lt-panel[data-status=error] .lt-status-dot{background:#ef4444;box-shadow:0 0 0 2px #ef444447}.lt-title{margin:0;font-size:13px;font-weight:600;line-height:1.3;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lt-header-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}.lt-body{display:flex;flex-direction:column;gap:10px;min-height:0;flex:1;overflow:hidden}.lt-actions{display:flex;align-items:stretch;gap:8px}.lt-speed-control{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px 4px 10px;background:#1e293be0;border:1px solid rgba(148,163,184,.24);border-radius:10px}.lt-speed-label{flex:0 0 auto;font-size:12px;font-weight:500;color:#cbd5e1;-webkit-user-select:none;user-select:none}.lt-speed-group{display:inline-flex;align-items:center;gap:3px;padding:2px;background:#94a3b838;border-radius:6px}.lt-speed-btn{margin:0;padding:3px 10px;appearance:none;border:1px solid transparent;border-radius:5px;background:transparent;color:#cbd5e1;font-family:inherit;font-size:11px;font-weight:600;line-height:1.3;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background-color .16s ease,color .16s ease,border-color .16s ease}.lt-speed-btn:hover:not(:disabled):not(.lt-speed-btn--active){color:#f8fafc;background:#94a3b829}.lt-speed-btn--active{background:linear-gradient(135deg,#d4006c,#a30052);color:#f8fafc;border-color:#ffffff1f}.lt-speed-btn:disabled{opacity:.55;cursor:not-allowed}.lt-speed-btn:focus-visible{outline:2px solid #f8fafc;outline-offset:1px}.lt-settings{display:flex;flex-direction:column;gap:8px;padding:9px 10px;max-height:290px;overflow-y:auto;background:#1e293be0;border:1px solid rgba(148,163,184,.42);border-radius:10px;scrollbar-width:thin;scrollbar-color:rgba(148,163,184,.35) transparent}.lt-settings::-webkit-scrollbar{width:4px}.lt-settings::-webkit-scrollbar-thumb{background:#94a3b859;border-radius:999px}.lt-settings-header{display:flex;align-items:center;justify-content:space-between;gap:8px}.lt-settings-title{margin:0;font-size:12px;font-weight:600;color:#f8fafc}.lt-settings-row{display:flex;flex-direction:column;gap:5px}.lt-settings-row--inline{flex-direction:row;align-items:center;justify-content:space-between}.lt-settings-label-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.lt-settings-label{font-size:11px;font-weight:500;color:#cbd5e1;-webkit-user-select:none;user-select:none}.lt-settings-value{font-size:11px;font-weight:600;color:#f8fafc;font-variant-numeric:tabular-nums}.lt-settings-range{width:100%;margin:0;accent-color:#d4006c;cursor:pointer}.lt-settings-presets,.lt-settings-segmented{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:2px;background:#94a3b838;border-radius:6px}.lt-settings-seg-btn{margin:0;padding:3px 6px;appearance:none;border:1px solid transparent;border-radius:5px;background:transparent;color:#cbd5e1;font-family:inherit;font-size:11px;font-weight:600;line-height:1.3;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background-color .16s ease,color .16s ease,border-color .16s ease}.lt-settings-seg-btn:hover:not(:disabled):not(.lt-settings-seg-btn--active){color:#f8fafc;background:#94a3b829}.lt-settings-seg-btn--active{background:linear-gradient(135deg,#d4006c,#a30052);color:#f8fafc;border-color:#ffffff1f}.lt-settings-seg-btn:focus-visible{outline:2px solid #f8fafc;outline-offset:1px}.lt-settings-toggle{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#e2e8f0;cursor:pointer;-webkit-user-select:none;user-select:none}.lt-settings-toggle input[type=checkbox]{margin:0;width:14px;height:14px;accent-color:#d4006c;cursor:pointer}.lt-settings-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid rgba(148,163,184,.24)}.lt-settings-note{margin:0;font-size:10px;color:#cbd5e1}.lt-progress{display:flex;flex-direction:column;gap:6px;padding:9px 10px;background:#1e293be0;border:1px solid rgba(148,163,184,.24);border-radius:10px}.lt-progress-header{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;line-height:1.3}.lt-progress-label{color:#cbd5e1;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lt-progress-text{flex:0 0 auto;color:#f8fafc;font-variant-numeric:tabular-nums;font-weight:600}.lt-progress-track{width:100%;height:7px;overflow:hidden;border-radius:999px;background:#94a3b838}.lt-progress-fill{width:0%;height:100%;border-radius:999px;background:linear-gradient(90deg,#d4006c,#38bdf8);transition:width .25s ease}.lt-confirm{display:flex;flex-direction:column;gap:8px;padding:10px 11px;background:#7f1d1d47;border:1px solid rgba(239,68,68,.55);border-left:3px solid #ef4444;border-radius:10px}.lt-confirm-title{margin:0;font-size:13px;font-weight:600;line-height:1.35;color:#f8fafc}.lt-confirm-message{margin:0;font-size:12px;line-height:1.5;color:#e2e8f0;overflow-wrap:anywhere}.lt-confirm-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}@media(max-width:480px){:host{top:16px;left:16px}.lt-panel{width:calc(100vw - 32px);max-height:calc(100vh - 32px)}}@media(prefers-reduced-motion:reduce){.lt-panel,.lt-panel *,.lt-panel *:before,.lt-panel *:after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}.lt-stats{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}.lt-stats:empty{display:none}.lt-stat-badge{display:inline-flex;align-items:center;gap:4px;margin:0;padding:3px 8px;background:#1e293be0;border:1px solid rgba(148,163,184,.24);border-radius:999px;font-size:11px;line-height:1.4;color:#cbd5e1;overflow-wrap:anywhere}.lt-stat-value{color:#f8fafc;font-weight:700;font-variant-numeric:tabular-nums}.lt-log-section{display:flex;flex-direction:column;gap:4px;min-height:0;flex:1}.lt-log-notice{margin:0;padding:2px 4px;font-size:11px;line-height:1.3;color:#94a3b8;text-align:center}.lt-log-list{margin:0;padding:0;list-style:none;max-height:280px;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:rgba(148,163,184,.45) transparent}.lt-log-list:empty{display:none}.lt-log-list:focus-visible{outline:2px solid #38bdf8;outline-offset:2px;border-radius:6px}.lt-log-list::-webkit-scrollbar{width:6px}.lt-log-list::-webkit-scrollbar-track{background:transparent}.lt-log-list::-webkit-scrollbar-thumb{background:#94a3b866;border-radius:3px}.lt-log-list::-webkit-scrollbar-thumb:hover{background:#94a3b8a6}.lt-log-item{margin:0 0 6px;padding:7px 10px;background:#1e293be0;border:1px solid rgba(148,163,184,.24);border-left:3px solid #38bdf8;border-radius:8px;color:#e2e8f0;font-size:12px;font-weight:500;line-height:1.45;list-style:none;overflow-wrap:anywhere}.lt-log-item:last-child{margin-bottom:0}.lt-log-item--animated{animation:lt-slide-in .25s ease-out}.lt-log-item--info{border-left-color:#38bdf8}.lt-log-item--success{border-left-color:#22c55e;color:#86efac}.lt-log-item--warning{border-left-color:#eab308;color:#fde047}.lt-log-item--error{border-left-color:#ef4444;color:#fca5a5}.lt-btn{position:relative;isolation:isolate;display:inline-flex;align-items:center;justify-content:center;flex:1;min-width:0;min-height:34px;margin:0;padding:7px 12px;appearance:none;border:1px solid transparent;border-radius:10px;background:linear-gradient(135deg,#d4006c,#a30052);box-shadow:0 4px 14px #a3005261;color:#f8fafc;font-family:inherit;font-size:12.5px;font-weight:600;line-height:1.35;text-align:center;cursor:pointer;-webkit-user-select:none;user-select:none;overflow-wrap:anywhere;transition:transform .16s ease,box-shadow .25s ease,background .25s ease,border-color .16s ease,opacity .16s ease}.lt-btn:hover:not(:disabled){background:linear-gradient(135deg,#b8005d,#8c0046);box-shadow:0 6px 18px #a300527a;transform:translateY(-1px)}.lt-btn:active:not(:disabled){background:linear-gradient(135deg,#9e0050,#75003a);transform:scale(.98) translateY(0);box-shadow:0 2px 8px #75003a66}.lt-btn:disabled{opacity:.65;cursor:not-allowed;transform:none}.lt-btn:focus-visible{outline:2px solid #f8fafc;outline-offset:2px}.lt-btn:before,.lt-btn:after{position:absolute;left:-20%;z-index:-1;display:none;width:140%;height:100%;content:"";background-repeat:no-repeat;pointer-events:none}.lt-btn:before{top:-75%;background-image:radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,transparent 20%,#ff2d8f 20%,transparent 30%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,transparent 10%,#ff2d8f 15%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%);background-size:10% 10%,20% 20%,15% 15%,20% 20%,18% 18%,10% 10%,15% 15%,10% 10%,18% 18%}.lt-btn:after{bottom:-75%;background-image:radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,transparent 10%,#ff2d8f 15%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%),radial-gradient(circle,#ff2d8f 20%,transparent 20%);background-size:15% 15%,20% 20%,18% 18%,20% 20%,15% 15%,10% 10%,20% 20%}.lt-btn--animate:before{display:block;animation:lt-top-bubbles ease-in-out .75s forwards}.lt-btn--animate:after{display:block;animation:lt-bottom-bubbles ease-in-out .75s forwards}.lt-btn--danger{background:linear-gradient(135deg,#dc2626,#991b1b);box-shadow:0 4px 14px #991b1b61}.lt-btn--danger:hover:not(:disabled){background:linear-gradient(135deg,#b91c1c,#7f1d1d);box-shadow:0 6px 18px #991b1b80}.lt-btn--danger:active:not(:disabled){background:linear-gradient(135deg,#7f1d1d 0% 100%)}.lt-btn--success{background:linear-gradient(135deg,#15803d,#166534);box-shadow:0 4px 12px #15803d59}.lt-btn--success:hover:not(:disabled){background:linear-gradient(135deg,#166534,#14532d);box-shadow:0 6px 16px #15803d73}.lt-btn--error{background:linear-gradient(135deg,#b91c1c,#7f1d1d);border-color:#ef44448c;box-shadow:0 4px 14px #991b1b61}.lt-btn--cancel,.lt-btn--secondary{flex:0 0 auto;background:#334155b8;border-color:#94a3b86b;box-shadow:none;color:#f8fafc;white-space:nowrap}.lt-btn--cancel:hover:not(:disabled),.lt-btn--secondary:hover:not(:disabled){background:#475569d9;box-shadow:none}.lt-btn--cancel:active:not(:disabled),.lt-btn--secondary:active:not(:disabled){background:#334155f2;box-shadow:none}.lt-btn--sm{flex:0 0 auto;min-height:30px;padding:5px 12px;font-size:12px;border-radius:6px}.lt-icon-btn{display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;margin:0;padding:0 6px;appearance:none;border:1px solid rgba(148,163,184,.24);border-radius:6px;background:#1e293be0;color:#cbd5e1;font-family:inherit;font-size:12px;font-weight:600;line-height:1;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background-color .16s ease,border-color .16s ease,color .16s ease}.lt-icon-btn:hover:not(:disabled){background:#475569d9;border-color:#94a3b86b;color:#f8fafc}.lt-icon-btn--active{background:#d4006c47;border-color:#f472b68c;color:#f8fafc}.lt-icon-btn--active:hover:not(:disabled){background:#d4006c6b;border-color:#f472b6c7}.lt-icon-btn:disabled{opacity:.45;cursor:not-allowed}.lt-icon-btn:focus-visible{outline:2px solid #f8fafc;outline-offset:2px}.lt-text-btn{margin:0;padding:2px 6px;appearance:none;border:1px solid rgba(148,163,184,.24);border-radius:6px;background:transparent;color:#cbd5e1;font-family:inherit;font-size:11px;font-weight:500;line-height:1.3;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background-color .16s ease,border-color .16s ease,color .16s ease}.lt-text-btn:hover:not(:disabled){background:#475569d9;border-color:#94a3b86b;color:#f8fafc}.lt-text-btn:focus-visible{outline:2px solid #f8fafc;outline-offset:1px}';
  const DEFAULT_MAX_LOG_ITEMS = 200;
  const ROOT_DATA_ATTR = "data-led-torrent-root";
  const FLUSH_INTERVAL_MS = 50;
  const FLUSH_BATCH_THRESHOLD = 30;
  const ANIMATED_ITEM_THRESHOLD = 10;
  const AUTO_SCROLL_THRESHOLD_PX = 24;
  const ANIMATION_DURATION_MS = 750;
  const ANIMATE_CLASS = "lt-btn--animate";
  const MIN_OPACITY = 20;
  const MAX_OPACITY = 100;
  const OPACITY_PREVIEW_MS = 900;
  const BUSY_STATUSES = new Set(["loading", "running", "cancelling"]);
  const SPEED_MODE_OPTIONS = [
    { mode: "safe", label: "稳健", title: "2 并发 · 拟人慢速（约 60 次/分，适合风控较严站点）" },
    { mode: "balanced", label: "均衡", title: "3 并发 · 拟人节奏 + 自动降速（约 135 次/分，推荐）" },
    { mode: "fast", label: "极速", title: "5 并发 · 快速拟人 + 自动降速（约 240 次/分）" }
  ];
  const PANEL_SIZE_OPTIONS = [
    { size: "mini", label: "迷你", title: "最紧凑（折叠态仅留状态点与 +）" },
    { size: "compact", label: "紧凑", title: "推荐宽度，遮挡较少" },
    { size: "normal", label: "标准", title: "更宽的日志与文字空间" }
  ];
  const OPACITY_PRESETS = [30, 60, 100];
  const DEFAULT_USER_SETTINGS = {
    collapsed: false,
    opacity: 100,
    hoverRestoreOpacity: true,
    panelSize: "compact",
    claimSpeedMode: "balanced",
    abandonSpeedMode: "safe"
  };
  function isValidSpeedMode(value) {
    return value === "safe" || value === "balanced" || value === "fast";
  }
  function isValidPanelSize(value) {
    return value === "mini" || value === "compact" || value === "normal";
  }
  function clampOpacity(value, fallback) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)));
    }
    return fallback;
  }
  function normalizeUserSettings(input) {
    if (typeof input !== "object" || input === null) {
      return { ...DEFAULT_USER_SETTINGS };
    }
    const record = input;
    return {
      collapsed: typeof record.collapsed === "boolean" ? record.collapsed : DEFAULT_USER_SETTINGS.collapsed,
      opacity: clampOpacity(record.opacity, DEFAULT_USER_SETTINGS.opacity),
      hoverRestoreOpacity: typeof record.hoverRestoreOpacity === "boolean" ? record.hoverRestoreOpacity : DEFAULT_USER_SETTINGS.hoverRestoreOpacity,
      panelSize: isValidPanelSize(record.panelSize) ? record.panelSize : DEFAULT_USER_SETTINGS.panelSize,
      claimSpeedMode: isValidSpeedMode(record.claimSpeedMode) ? record.claimSpeedMode : DEFAULT_USER_SETTINGS.claimSpeedMode,
      abandonSpeedMode: isValidSpeedMode(record.abandonSpeedMode) ? record.abandonSpeedMode : DEFAULT_USER_SETTINGS.abandonSpeedMode
    };
  }
  function formatEta(seconds) {
    const safeSeconds = Math.max(1, Math.ceil(seconds));
    if (safeSeconds < 60) {
      return `约 ${safeSeconds}秒`;
    }
    const minutes = Math.floor(safeSeconds / 60);
    const remainder = safeSeconds % 60;
    if (remainder === 0) {
      return `约 ${minutes}分钟`;
    }
    return `约 ${minutes}分${remainder}秒`;
  }
  class UIManager {
    elements;
    maxLogItems;
    messageQueue = [];
    updateTimer = null;
    previewTimer = null;
    trimmedCount = 0;
    settings = { ...DEFAULT_USER_SETTINGS };
    settingsOpen = false;
    settingsChangeHandler = null;
    collapsedChangeHandler = null;
    destroyHandlers = [];
    destroyed = false;
    cancelHandler = null;
    pendingConfirmResolve = null;
    speedMode = "balanced";
    speedModeChangeHandler = null;
    speedButtonHandlers;
    sizeButtonHandlers;
    claimSpeedButtonHandlers;
    abandonSpeedButtonHandlers;
    opacityPresetHandlers = new Map();
    onSettingsButtonClick = () => {
      if (this.settingsOpen) {
        this.closeSettings();
      } else {
        this.openSettings();
      }
    };
    onSettingsCloseClick = () => {
      this.closeSettings();
    };
    onSettingsResetClick = () => {
      if (this.destroyed) {
        return;
      }
      this.settings = { ...DEFAULT_USER_SETTINGS };
      this.applySettingsToDOM();
      this.emitSettingsChange();
    };
    onSettingsKeyDown = (event) => {
      if (event.key === "Escape" && this.settingsOpen) {
        event.stopPropagation();
        this.closeSettings();
      }
    };
    onOpacityRangeInput = () => {
      if (this.destroyed) {
        return;
      }
      const next = clampOpacity(Number(this.elements.opacityRange.value), this.settings.opacity);
      this.settings.opacity = next;
      this.applyOpacityToDOM();
      this.triggerOpacityPreview();
      this.emitSettingsChange();
    };
    onHoverRestoreChange = () => {
      if (this.destroyed) {
        return;
      }
      this.settings.hoverRestoreOpacity = this.elements.hoverRestoreCheckbox.checked;
      this.applyOpacityToDOM();
      this.emitSettingsChange();
    };
    onCollapsedCheckboxChange = () => {
      if (this.destroyed) {
        return;
      }
      const next = this.elements.collapsedCheckbox.checked;
      this.setCollapsed(next);
      this.collapsedChangeHandler?.(next);
      this.emitSettingsChange();
    };
    onCollapseClick = () => {
      const next = !this.settings.collapsed;
      this.setCollapsed(next);
      this.collapsedChangeHandler?.(next);
      this.emitSettingsChange();
    };
    onClearClick = () => {
      this.clearMessages();
    };
    onCancelClick = () => {
      if (!this.cancelHandler)
        return;
      this.elements.cancelButton.disabled = true;
      this.cancelHandler();
    };
    onConfirmOkClick = () => {
      this.resolvePendingConfirm(true);
    };
    onConfirmCancelClick = () => {
      this.resolvePendingConfirm(false);
    };
    onConfirmKeyDown = (event) => {
      if (event.key === "Escape" && this.pendingConfirmResolve) {
        event.stopPropagation();
        this.resolvePendingConfirm(false);
      }
    };
    constructor(elements, maxLogItems = DEFAULT_MAX_LOG_ITEMS) {
      this.elements = elements;
      this.maxLogItems = Math.max(1, Math.floor(maxLogItems));
      this.speedButtonHandlers = {
        safe: () => this.selectSpeedMode("safe"),
        balanced: () => this.selectSpeedMode("balanced"),
        fast: () => this.selectSpeedMode("fast")
      };
      this.sizeButtonHandlers = {
        mini: () => this.updateSetting("panelSize", "mini"),
        compact: () => this.updateSetting("panelSize", "compact"),
        normal: () => this.updateSetting("panelSize", "normal")
      };
      this.claimSpeedButtonHandlers = {
        safe: () => this.updateSetting("claimSpeedMode", "safe"),
        balanced: () => this.updateSetting("claimSpeedMode", "balanced"),
        fast: () => this.updateSetting("claimSpeedMode", "fast")
      };
      this.abandonSpeedButtonHandlers = {
        safe: () => this.updateSetting("abandonSpeedMode", "safe"),
        balanced: () => this.updateSetting("abandonSpeedMode", "balanced"),
        fast: () => this.updateSetting("abandonSpeedMode", "fast")
      };
      this.elements.settingsButton.addEventListener("click", this.onSettingsButtonClick);
      this.elements.settingsCloseButton.addEventListener("click", this.onSettingsCloseClick);
      this.elements.settingsResetButton.addEventListener("click", this.onSettingsResetClick);
      this.elements.settingsContainer.addEventListener("keydown", this.onSettingsKeyDown);
      this.elements.opacityRange.addEventListener("input", this.onOpacityRangeInput);
      this.elements.hoverRestoreCheckbox.addEventListener("change", this.onHoverRestoreChange);
      this.elements.collapsedCheckbox.addEventListener("change", this.onCollapsedCheckboxChange);
      this.elements.collapseButton.addEventListener("click", this.onCollapseClick);
      this.elements.clearButton.addEventListener("click", this.onClearClick);
      this.elements.cancelButton.addEventListener("click", this.onCancelClick);
      this.elements.confirmOkButton.addEventListener("click", this.onConfirmOkClick);
      this.elements.confirmCancelButton.addEventListener("click", this.onConfirmCancelClick);
      this.elements.confirmContainer.addEventListener("keydown", this.onConfirmKeyDown);
      for (const option of SPEED_MODE_OPTIONS) {
        this.elements.speedButtons[option.mode].addEventListener("click", this.speedButtonHandlers[option.mode]);
        this.elements.claimSpeedButtons[option.mode].addEventListener("click", this.claimSpeedButtonHandlers[option.mode]);
        this.elements.abandonSpeedButtons[option.mode].addEventListener("click", this.abandonSpeedButtonHandlers[option.mode]);
      }
      for (const option of PANEL_SIZE_OPTIONS) {
        this.elements.sizeButtons[option.size].addEventListener("click", this.sizeButtonHandlers[option.size]);
      }
      for (const preset of this.elements.opacityPresetButtons) {
        const handler = () => {
          if (this.destroyed) {
            return;
          }
          this.settings.opacity = preset.value;
          this.applyOpacityToDOM();
          this.triggerOpacityPreview();
          this.emitSettingsChange();
        };
        this.opacityPresetHandlers.set(preset.button, handler);
        preset.button.addEventListener("click", handler);
      }
      this.applySettingsToDOM();
      this.applySpeedModeUI();
    }
setTitle(title) {
      this.elements.titleEl.textContent = title;
      this.elements.panel.setAttribute("aria-label", title);
    }
setStatus(status, buttonText) {
      const isBusy = BUSY_STATUSES.has(status);
      const { panel, button } = this.elements;
      panel.dataset.status = status;
      button.setAttribute("aria-busy", String(isBusy));
      button.disabled = isBusy;
      button.classList.toggle("lt-btn--success", status === "success");
      button.classList.toggle("lt-btn--error", status === "error");
      for (const option of SPEED_MODE_OPTIONS) {
        this.elements.speedButtons[option.mode].disabled = isBusy;
      }
      if (buttonText !== void 0) {
        this.updateButton(buttonText);
      }
    }
updateButton(text) {
      this.elements.button.textContent = text;
    }
updateProgress(current, total, label, etaSeconds) {
      const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
      const rawCurrent = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0;
      const safeCurrent = safeTotal > 0 ? Math.min(rawCurrent, safeTotal) : rawCurrent;
      const percent = safeTotal > 0 ? Math.round(safeCurrent / safeTotal * 100) : 0;
      const baseText = `${safeCurrent} / ${safeTotal} (${percent}%)`;
      const showEta = etaSeconds != null && Number.isFinite(etaSeconds) && etaSeconds > 0 && safeCurrent < safeTotal;
      const formatted = showEta ? `${baseText} · ${formatEta(etaSeconds)}` : baseText;
      const { progressContainer, progressBar, progressFill, progressLabel, progressText } = this.elements;
      progressContainer.hidden = false;
      progressText.textContent = formatted;
      if (label !== void 0) {
        progressLabel.textContent = label;
      }
      progressFill.style.width = `${percent}%`;
      progressBar.setAttribute("aria-valuemin", "0");
      progressBar.setAttribute("aria-valuemax", String(safeTotal));
      progressBar.setAttribute("aria-valuenow", String(safeCurrent));
      progressBar.setAttribute("aria-valuetext", formatted);
    }
addMessage(message, level = "info") {
      if (this.destroyed)
        return;
      this.messageQueue.push({ message, level });
      if (this.messageQueue.length >= FLUSH_BATCH_THRESHOLD) {
        this.flush();
        return;
      }
      if (this.updateTimer === null) {
        this.updateTimer = window.setTimeout(() => {
          this.flushMessages();
        }, FLUSH_INTERVAL_MS);
      }
    }
flush() {
      if (this.updateTimer !== null) {
        clearTimeout(this.updateTimer);
        this.updateTimer = null;
      }
      this.flushMessages();
    }
clearMessages() {
      if (this.updateTimer !== null) {
        clearTimeout(this.updateTimer);
        this.updateTimer = null;
      }
      this.messageQueue = [];
      this.trimmedCount = 0;
      this.elements.messageList.replaceChildren();
      this.updateLogNotice();
    }
showStats(stats) {
      const fragment = document.createDocumentFragment();
      for (const [key, value] of Object.entries(stats)) {
        const item = document.createElement("li");
        item.className = "lt-stat-badge";
        const labelEl = document.createElement("span");
        labelEl.textContent = `${key}:`;
        const valueEl = document.createElement("strong");
        valueEl.className = "lt-stat-value";
        valueEl.textContent = String(value);
        item.appendChild(labelEl);
        item.appendChild(valueEl);
        fragment.appendChild(item);
      }
      this.elements.statsList.replaceChildren(fragment);
    }
setDisabled(disabled) {
      this.elements.button.disabled = disabled;
    }
setOnCancel(handler) {
      this.cancelHandler = handler;
      this.elements.cancelButton.hidden = handler === null;
      this.elements.cancelButton.disabled = false;
    }
getSpeedMode() {
      return this.speedMode;
    }
setSpeedMode(mode) {
      this.speedMode = mode;
      this.applySpeedModeUI();
    }
onSpeedModeChange(handler) {
      this.speedModeChangeHandler = handler;
    }
isCollapsed() {
      return this.settings.collapsed;
    }
setCollapsed(collapsed) {
      this.settings.collapsed = collapsed;
      this.applyCollapsedToDOM();
    }
onCollapsedChange(handler) {
      this.collapsedChangeHandler = handler;
    }
getSettings() {
      return { ...this.settings };
    }
applySettings(settings) {
      this.settings = normalizeUserSettings(settings);
      this.applySettingsToDOM();
    }
onSettingsChange(handler) {
      this.settingsChangeHandler = handler;
    }
openSettings() {
      if (this.destroyed) {
        return;
      }
      if (this.settings.collapsed) {
        this.settings.collapsed = false;
        this.applyCollapsedToDOM();
      }
      this.settingsOpen = true;
      this.elements.settingsContainer.hidden = false;
      this.elements.panel.dataset.settingsOpen = "true";
      this.elements.settingsButton.classList.add("lt-icon-btn--active");
      this.elements.settingsButton.setAttribute("aria-expanded", "true");
      this.elements.opacityRange.focus();
    }
closeSettings() {
      this.settingsOpen = false;
      this.clearOpacityPreview();
      this.elements.settingsContainer.hidden = true;
      delete this.elements.panel.dataset.settingsOpen;
      this.elements.settingsButton.classList.remove("lt-icon-btn--active");
      this.elements.settingsButton.setAttribute("aria-expanded", "false");
    }
onDestroy(handler) {
      if (this.destroyed) {
        handler();
        return;
      }
      this.destroyHandlers.push(handler);
    }
requestConfirm(options) {
      if (this.destroyed) {
        return Promise.resolve(false);
      }
      if (this.pendingConfirmResolve) {
        this.resolvePendingConfirm(false);
      }
      if (this.settings.collapsed) {
        this.setCollapsed(false);
      }
      const { confirmContainer, confirmTitle, confirmMessage, confirmOkButton, confirmCancelButton } = this.elements;
      confirmTitle.textContent = options.title;
      confirmMessage.textContent = options.message;
      confirmOkButton.textContent = options.confirmText ?? "确认";
      confirmCancelButton.textContent = options.cancelText ?? "取消";
      confirmOkButton.classList.toggle("lt-btn--danger", Boolean(options.danger));
      confirmContainer.hidden = false;
      this.elements.panel.dataset.confirming = "true";
      const focusTarget = options.danger ? confirmCancelButton : confirmOkButton;
      focusTarget.focus();
      return new Promise((resolve) => {
        this.pendingConfirmResolve = resolve;
      });
    }
getButton() {
      return this.elements.button;
    }
getHost() {
      return this.elements.host;
    }
getMessageList() {
      return this.elements.messageList;
    }
destroy() {
      if (this.destroyed)
        return;
      this.destroyed = true;
      if (this.updateTimer !== null) {
        clearTimeout(this.updateTimer);
        this.updateTimer = null;
      }
      this.clearOpacityPreview();
      this.messageQueue = [];
      this.resolvePendingConfirm(false);
      this.cancelHandler = null;
      this.speedModeChangeHandler = null;
      this.collapsedChangeHandler = null;
      this.settingsChangeHandler = null;
      ButtonAnimator.cancel(this.elements.button);
      ButtonAnimator.cancel(this.elements.cancelButton);
      this.elements.settingsButton.removeEventListener("click", this.onSettingsButtonClick);
      this.elements.settingsCloseButton.removeEventListener("click", this.onSettingsCloseClick);
      this.elements.settingsResetButton.removeEventListener("click", this.onSettingsResetClick);
      this.elements.settingsContainer.removeEventListener("keydown", this.onSettingsKeyDown);
      this.elements.opacityRange.removeEventListener("input", this.onOpacityRangeInput);
      this.elements.hoverRestoreCheckbox.removeEventListener("change", this.onHoverRestoreChange);
      this.elements.collapsedCheckbox.removeEventListener("change", this.onCollapsedCheckboxChange);
      this.elements.collapseButton.removeEventListener("click", this.onCollapseClick);
      this.elements.clearButton.removeEventListener("click", this.onClearClick);
      this.elements.cancelButton.removeEventListener("click", this.onCancelClick);
      this.elements.confirmOkButton.removeEventListener("click", this.onConfirmOkClick);
      this.elements.confirmCancelButton.removeEventListener("click", this.onConfirmCancelClick);
      this.elements.confirmContainer.removeEventListener("keydown", this.onConfirmKeyDown);
      for (const option of SPEED_MODE_OPTIONS) {
        this.elements.speedButtons[option.mode].removeEventListener("click", this.speedButtonHandlers[option.mode]);
        this.elements.claimSpeedButtons[option.mode].removeEventListener("click", this.claimSpeedButtonHandlers[option.mode]);
        this.elements.abandonSpeedButtons[option.mode].removeEventListener("click", this.abandonSpeedButtonHandlers[option.mode]);
      }
      for (const option of PANEL_SIZE_OPTIONS) {
        this.elements.sizeButtons[option.size].removeEventListener("click", this.sizeButtonHandlers[option.size]);
      }
      for (const [btn, handler] of this.opacityPresetHandlers) {
        btn.removeEventListener("click", handler);
      }
      this.opacityPresetHandlers.clear();
      const handlers = this.destroyHandlers;
      this.destroyHandlers = [];
      for (const handler of handlers) {
        try {
          handler();
        } catch {
        }
      }
      this.elements.host.remove();
    }
    flushMessages() {
      this.updateTimer = null;
      if (this.messageQueue.length === 0)
        return;
      const { messageList } = this.elements;
      const shouldScroll = this.isNearBottom(messageList);
      let batch = this.messageQueue;
      this.messageQueue = [];
      if (batch.length > this.maxLogItems) {
        const overflow = batch.length - this.maxLogItems;
        this.trimmedCount += overflow;
        batch = batch.slice(overflow);
        messageList.replaceChildren();
      }
      const animate = batch.length <= ANIMATED_ITEM_THRESHOLD;
      const fragment = document.createDocumentFragment();
      for (const entry of batch) {
        fragment.appendChild(UICreator.createMessageItem(entry.message, entry.level, animate));
      }
      messageList.appendChild(fragment);
      while (messageList.childElementCount > this.maxLogItems && messageList.firstElementChild) {
        messageList.firstElementChild.remove();
        this.trimmedCount += 1;
      }
      this.updateLogNotice();
      if (shouldScroll) {
        messageList.scrollTop = messageList.scrollHeight;
      }
    }
    isNearBottom(element) {
      if (element.scrollHeight <= element.clientHeight)
        return true;
      return element.scrollHeight - element.scrollTop - element.clientHeight <= AUTO_SCROLL_THRESHOLD_PX;
    }
    updateLogNotice() {
      const { logNotice } = this.elements;
      if (this.trimmedCount > 0) {
        logNotice.hidden = false;
        logNotice.textContent = `已省略 ${this.trimmedCount} 条更早日志`;
      } else {
        logNotice.hidden = true;
        logNotice.textContent = "";
      }
    }
    updateSetting(key, value) {
      if (this.destroyed || this.settings[key] === value) {
        return;
      }
      this.settings[key] = value;
      this.applySettingsToDOM();
      this.emitSettingsChange();
    }
    emitSettingsChange() {
      this.settingsChangeHandler?.(this.getSettings());
    }
    applySettingsToDOM() {
      this.applyCollapsedToDOM();
      this.applyOpacityToDOM();
      this.elements.panel.dataset.size = this.settings.panelSize;
      this.elements.hoverRestoreCheckbox.checked = this.settings.hoverRestoreOpacity;
      this.elements.collapsedCheckbox.checked = this.settings.collapsed;
      for (const option of PANEL_SIZE_OPTIONS) {
        const btn = this.elements.sizeButtons[option.size];
        const active = option.size === this.settings.panelSize;
        btn.setAttribute("aria-checked", String(active));
        btn.classList.toggle("lt-settings-seg-btn--active", active);
      }
      for (const option of SPEED_MODE_OPTIONS) {
        const claimBtn = this.elements.claimSpeedButtons[option.mode];
        const claimActive = option.mode === this.settings.claimSpeedMode;
        claimBtn.setAttribute("aria-checked", String(claimActive));
        claimBtn.classList.toggle("lt-settings-seg-btn--active", claimActive);
        const abandonBtn = this.elements.abandonSpeedButtons[option.mode];
        const abandonActive = option.mode === this.settings.abandonSpeedMode;
        abandonBtn.setAttribute("aria-checked", String(abandonActive));
        abandonBtn.classList.toggle("lt-settings-seg-btn--active", abandonActive);
      }
    }
    applyCollapsedToDOM() {
      const { panel, collapseButton, collapsedCheckbox } = this.elements;
      const collapsed = this.settings.collapsed;
      panel.classList.toggle("lt-panel--collapsed", collapsed);
      collapseButton.setAttribute("aria-expanded", String(!collapsed));
      collapseButton.setAttribute("aria-label", collapsed ? "展开面板" : "折叠面板");
      collapseButton.title = collapsed ? "展开面板" : "折叠面板";
      collapseButton.textContent = collapsed ? "+" : "−";
      collapsedCheckbox.checked = collapsed;
    }
    applyOpacityToDOM() {
      const { panel, opacityRange, opacityValueEl, opacityPresetButtons } = this.elements;
      const percent = clampOpacity(this.settings.opacity, DEFAULT_USER_SETTINGS.opacity);
      this.settings.opacity = percent;
      panel.style.setProperty("--lt-idle-opacity", String(percent / 100));
      panel.dataset.hoverRestore = String(this.settings.hoverRestoreOpacity);
      opacityRange.value = String(percent);
      opacityValueEl.textContent = `${percent}%`;
      for (const preset of opacityPresetButtons) {
        const active = preset.value === percent;
        preset.button.setAttribute("aria-pressed", String(active));
        preset.button.classList.toggle("lt-settings-seg-btn--active", active);
      }
    }
    triggerOpacityPreview() {
      this.clearOpacityPreview();
      this.elements.panel.dataset.previewOpacity = "true";
      this.previewTimer = window.setTimeout(() => {
        this.previewTimer = null;
        delete this.elements.panel.dataset.previewOpacity;
      }, OPACITY_PREVIEW_MS);
    }
    clearOpacityPreview() {
      if (this.previewTimer !== null) {
        clearTimeout(this.previewTimer);
        this.previewTimer = null;
      }
      delete this.elements.panel.dataset.previewOpacity;
    }
    selectSpeedMode(mode) {
      if (this.destroyed || this.elements.speedButtons[mode].disabled) {
        return;
      }
      if (this.speedMode === mode) {
        return;
      }
      this.speedMode = mode;
      this.applySpeedModeUI();
      this.speedModeChangeHandler?.(mode);
    }
    applySpeedModeUI() {
      for (const option of SPEED_MODE_OPTIONS) {
        const btn = this.elements.speedButtons[option.mode];
        const active = option.mode === this.speedMode;
        btn.setAttribute("aria-checked", String(active));
        btn.classList.toggle("lt-speed-btn--active", active);
      }
    }
    resolvePendingConfirm(confirmed) {
      const resolve = this.pendingConfirmResolve;
      this.pendingConfirmResolve = null;
      this.elements.confirmContainer.hidden = true;
      delete this.elements.panel.dataset.confirming;
      if (resolve) {
        resolve(confirmed);
      }
    }
  }
  function createSegmentedSpeedGroup(ariaLabel, datasetKey) {
    const group = document.createElement("div");
    group.className = "lt-settings-segmented";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", ariaLabel);
    const buttons = {};
    for (const option of SPEED_MODE_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lt-settings-seg-btn";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.dataset[datasetKey] = option.mode;
      btn.title = option.title;
      btn.textContent = option.label;
      buttons[option.mode] = btn;
      group.appendChild(btn);
    }
    return { group, buttons };
  }
  class UICreator {
static createPanel() {
      const host = document.createElement("div");
      host.setAttribute(ROOT_DATA_ATTR, "true");
      const shadowRoot = host.attachShadow({ mode: "open" });
      const styleEl = document.createElement("style");
      styleEl.textContent = panelStyles;
      const panel = document.createElement("section");
      panel.className = "lt-panel";
      panel.dataset.status = "idle";
      panel.dataset.size = DEFAULT_USER_SETTINGS.panelSize;
      panel.dataset.hoverRestore = String(DEFAULT_USER_SETTINGS.hoverRestoreOpacity);
      panel.setAttribute("role", "region");
      panel.setAttribute("aria-label", "LED Torrent 操作面板");
      const header = document.createElement("header");
      header.className = "lt-header";
      const titleGroup = document.createElement("div");
      titleGroup.className = "lt-title-group";
      const statusDot = document.createElement("span");
      statusDot.className = "lt-status-dot";
      statusDot.setAttribute("aria-hidden", "true");
      const titleEl = document.createElement("h2");
      titleEl.className = "lt-title";
      titleEl.textContent = "LED Torrent";
      titleGroup.appendChild(statusDot);
      titleGroup.appendChild(titleEl);
      const headerActions = document.createElement("div");
      headerActions.className = "lt-header-actions";
      const settingsButton = document.createElement("button");
      settingsButton.type = "button";
      settingsButton.className = "lt-icon-btn";
      settingsButton.dataset.action = "settings";
      settingsButton.setAttribute("aria-label", "统一设置");
      settingsButton.setAttribute("aria-expanded", "false");
      settingsButton.title = "统一设置（透明度、折叠记忆、尺寸与默认节奏）";
      settingsButton.textContent = "设";
      const clearButton = document.createElement("button");
      clearButton.type = "button";
      clearButton.className = "lt-icon-btn";
      clearButton.setAttribute("aria-label", "清空日志");
      clearButton.title = "清空日志";
      clearButton.textContent = "清";
      const collapseButton = document.createElement("button");
      collapseButton.type = "button";
      collapseButton.className = "lt-icon-btn";
      collapseButton.dataset.action = "collapse";
      collapseButton.setAttribute("aria-label", "折叠面板");
      collapseButton.setAttribute("aria-expanded", "true");
      collapseButton.title = "折叠面板";
      collapseButton.textContent = "−";
      headerActions.appendChild(settingsButton);
      headerActions.appendChild(clearButton);
      headerActions.appendChild(collapseButton);
      header.appendChild(titleGroup);
      header.appendChild(headerActions);
      const body = document.createElement("div");
      body.className = "lt-body";
      const actions = document.createElement("div");
      actions.className = "lt-actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lt-btn";
      button.setAttribute("aria-busy", "false");
      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.className = "lt-btn lt-btn--cancel";
      cancelButton.textContent = "停止";
      cancelButton.hidden = true;
      actions.appendChild(button);
      actions.appendChild(cancelButton);
      const speedControl = document.createElement("div");
      speedControl.className = "lt-speed-control";
      const speedLabel = document.createElement("span");
      speedLabel.className = "lt-speed-label";
      speedLabel.textContent = "节奏";
      const speedGroup = document.createElement("div");
      speedGroup.className = "lt-speed-group";
      speedGroup.setAttribute("role", "radiogroup");
      speedGroup.setAttribute("aria-label", "并发节奏档位");
      const speedButtons = {};
      for (const option of SPEED_MODE_OPTIONS) {
        const speedBtn = document.createElement("button");
        speedBtn.type = "button";
        speedBtn.className = option.mode === "balanced" ? "lt-speed-btn lt-speed-btn--active" : "lt-speed-btn";
        speedBtn.setAttribute("role", "radio");
        speedBtn.setAttribute("aria-checked", String(option.mode === "balanced"));
        speedBtn.dataset.speed = option.mode;
        speedBtn.title = option.title;
        speedBtn.textContent = option.label;
        speedButtons[option.mode] = speedBtn;
        speedGroup.appendChild(speedBtn);
      }
      speedControl.appendChild(speedLabel);
      speedControl.appendChild(speedGroup);
      const settingsContainer = document.createElement("div");
      settingsContainer.className = "lt-settings";
      settingsContainer.hidden = true;
      settingsContainer.setAttribute("role", "dialog");
      settingsContainer.setAttribute("aria-modal", "false");
      settingsContainer.setAttribute("aria-label", "统一设置");
      const settingsHeader = document.createElement("div");
      settingsHeader.className = "lt-settings-header";
      const settingsTitle = document.createElement("p");
      settingsTitle.className = "lt-settings-title";
      settingsTitle.textContent = "统一设置 · 全站同步";
      const settingsCloseButton = document.createElement("button");
      settingsCloseButton.type = "button";
      settingsCloseButton.className = "lt-text-btn";
      settingsCloseButton.dataset.action = "close-settings";
      settingsCloseButton.textContent = "完成";
      settingsHeader.appendChild(settingsTitle);
      settingsHeader.appendChild(settingsCloseButton);
      const opacityRow = document.createElement("div");
      opacityRow.className = "lt-settings-row";
      const opacityLabelRow = document.createElement("div");
      opacityLabelRow.className = "lt-settings-label-row";
      const opacityLabel = document.createElement("label");
      opacityLabel.className = "lt-settings-label";
      opacityLabel.htmlFor = "lt-opacity-range";
      opacityLabel.textContent = "面板透明度";
      const opacityValueEl = document.createElement("span");
      opacityValueEl.className = "lt-settings-value";
      opacityValueEl.textContent = `${DEFAULT_USER_SETTINGS.opacity}%`;
      opacityLabelRow.appendChild(opacityLabel);
      opacityLabelRow.appendChild(opacityValueEl);
      const opacityRange = document.createElement("input");
      opacityRange.id = "lt-opacity-range";
      opacityRange.type = "range";
      opacityRange.className = "lt-settings-range";
      opacityRange.min = String(MIN_OPACITY);
      opacityRange.max = String(MAX_OPACITY);
      opacityRange.step = "5";
      opacityRange.value = String(DEFAULT_USER_SETTINGS.opacity);
      const opacityPresetsEl = document.createElement("div");
      opacityPresetsEl.className = "lt-settings-presets";
      const opacityPresetButtons = OPACITY_PRESETS.map((value) => {
        const presetBtn = document.createElement("button");
        presetBtn.type = "button";
        presetBtn.className = "lt-settings-seg-btn";
        presetBtn.dataset.opacityPreset = String(value);
        presetBtn.setAttribute("aria-pressed", "false");
        presetBtn.textContent = `${value}%`;
        opacityPresetsEl.appendChild(presetBtn);
        return { value, button: presetBtn };
      });
      opacityRow.appendChild(opacityLabelRow);
      opacityRow.appendChild(opacityRange);
      opacityRow.appendChild(opacityPresetsEl);
      const hoverRestoreLabel = document.createElement("label");
      hoverRestoreLabel.className = "lt-settings-toggle";
      const hoverRestoreText = document.createElement("span");
      hoverRestoreText.textContent = "悬停时自动恢复清晰";
      const hoverRestoreCheckbox = document.createElement("input");
      hoverRestoreCheckbox.type = "checkbox";
      hoverRestoreCheckbox.dataset.setting = "hoverRestoreOpacity";
      hoverRestoreCheckbox.checked = DEFAULT_USER_SETTINGS.hoverRestoreOpacity;
      hoverRestoreLabel.appendChild(hoverRestoreText);
      hoverRestoreLabel.appendChild(hoverRestoreCheckbox);
      const collapsedLabel = document.createElement("label");
      collapsedLabel.className = "lt-settings-toggle";
      const collapsedText = document.createElement("span");
      collapsedText.textContent = "跨站默认折叠面板";
      const collapsedCheckbox = document.createElement("input");
      collapsedCheckbox.type = "checkbox";
      collapsedCheckbox.dataset.setting = "collapsed";
      collapsedCheckbox.checked = DEFAULT_USER_SETTINGS.collapsed;
      collapsedLabel.appendChild(collapsedText);
      collapsedLabel.appendChild(collapsedCheckbox);
      const sizeRow = document.createElement("div");
      sizeRow.className = "lt-settings-row";
      const sizeLabel = document.createElement("span");
      sizeLabel.className = "lt-settings-label";
      sizeLabel.textContent = "面板尺寸";
      const sizeGroup = document.createElement("div");
      sizeGroup.className = "lt-settings-segmented";
      sizeGroup.setAttribute("role", "radiogroup");
      sizeGroup.setAttribute("aria-label", "面板尺寸");
      const sizeButtons = {};
      for (const option of PANEL_SIZE_OPTIONS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lt-settings-seg-btn";
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", "false");
        btn.dataset.panelSize = option.size;
        btn.title = option.title;
        btn.textContent = option.label;
        sizeButtons[option.size] = btn;
        sizeGroup.appendChild(btn);
      }
      sizeRow.appendChild(sizeLabel);
      sizeRow.appendChild(sizeGroup);
      const claimSpeedRow = document.createElement("div");
      claimSpeedRow.className = "lt-settings-row";
      const claimSpeedLabel = document.createElement("span");
      claimSpeedLabel.className = "lt-settings-label";
      claimSpeedLabel.textContent = "默认领种节奏";
      const { group: claimSpeedGroup, buttons: claimSpeedButtons } = createSegmentedSpeedGroup("默认领种节奏", "claimSpeed");
      claimSpeedRow.appendChild(claimSpeedLabel);
      claimSpeedRow.appendChild(claimSpeedGroup);
      const abandonSpeedRow = document.createElement("div");
      abandonSpeedRow.className = "lt-settings-row";
      const abandonSpeedLabel = document.createElement("span");
      abandonSpeedLabel.className = "lt-settings-label";
      abandonSpeedLabel.textContent = "默认弃种节奏";
      const { group: abandonSpeedGroup, buttons: abandonSpeedButtons } = createSegmentedSpeedGroup("默认弃种节奏", "abandonSpeed");
      abandonSpeedRow.appendChild(abandonSpeedLabel);
      abandonSpeedRow.appendChild(abandonSpeedGroup);
      const settingsFooter = document.createElement("div");
      settingsFooter.className = "lt-settings-footer";
      const settingsNote = document.createElement("p");
      settingsNote.className = "lt-settings-note";
      settingsNote.textContent = "经油猴存储跨站实时同步";
      const settingsResetButton = document.createElement("button");
      settingsResetButton.type = "button";
      settingsResetButton.className = "lt-text-btn";
      settingsResetButton.dataset.action = "reset-settings";
      settingsResetButton.textContent = "恢复默认";
      settingsFooter.appendChild(settingsNote);
      settingsFooter.appendChild(settingsResetButton);
      settingsContainer.appendChild(settingsHeader);
      settingsContainer.appendChild(opacityRow);
      settingsContainer.appendChild(hoverRestoreLabel);
      settingsContainer.appendChild(collapsedLabel);
      settingsContainer.appendChild(sizeRow);
      settingsContainer.appendChild(claimSpeedRow);
      settingsContainer.appendChild(abandonSpeedRow);
      settingsContainer.appendChild(settingsFooter);
      const progressContainer = document.createElement("div");
      progressContainer.className = "lt-progress";
      progressContainer.hidden = true;
      const progressHeader = document.createElement("div");
      progressHeader.className = "lt-progress-header";
      const progressLabel = document.createElement("span");
      progressLabel.className = "lt-progress-label";
      progressLabel.textContent = "处理进度";
      const progressText = document.createElement("span");
      progressText.className = "lt-progress-text";
      progressText.textContent = "0 / 0 (0%)";
      progressHeader.appendChild(progressLabel);
      progressHeader.appendChild(progressText);
      const progressBar = document.createElement("div");
      progressBar.className = "lt-progress-track";
      progressBar.setAttribute("role", "progressbar");
      progressBar.setAttribute("aria-label", "任务进度");
      progressBar.setAttribute("aria-valuemin", "0");
      progressBar.setAttribute("aria-valuemax", "0");
      progressBar.setAttribute("aria-valuenow", "0");
      const progressFill = document.createElement("div");
      progressFill.className = "lt-progress-fill";
      progressBar.appendChild(progressFill);
      progressContainer.appendChild(progressHeader);
      progressContainer.appendChild(progressBar);
      const confirmContainer = document.createElement("div");
      confirmContainer.className = "lt-confirm";
      confirmContainer.hidden = true;
      confirmContainer.setAttribute("role", "alertdialog");
      confirmContainer.setAttribute("aria-modal", "false");
      confirmContainer.setAttribute("aria-labelledby", "lt-confirm-title");
      confirmContainer.setAttribute("aria-describedby", "lt-confirm-message");
      const confirmTitle = document.createElement("p");
      confirmTitle.id = "lt-confirm-title";
      confirmTitle.className = "lt-confirm-title";
      const confirmMessage = document.createElement("p");
      confirmMessage.id = "lt-confirm-message";
      confirmMessage.className = "lt-confirm-message";
      const confirmActions = document.createElement("div");
      confirmActions.className = "lt-confirm-actions";
      const confirmCancelButton = document.createElement("button");
      confirmCancelButton.type = "button";
      confirmCancelButton.className = "lt-btn lt-btn--secondary lt-btn--sm";
      confirmCancelButton.textContent = "取消";
      const confirmOkButton = document.createElement("button");
      confirmOkButton.type = "button";
      confirmOkButton.className = "lt-btn lt-btn--sm";
      confirmOkButton.textContent = "确认";
      confirmActions.appendChild(confirmCancelButton);
      confirmActions.appendChild(confirmOkButton);
      confirmContainer.appendChild(confirmTitle);
      confirmContainer.appendChild(confirmMessage);
      confirmContainer.appendChild(confirmActions);
      const statsList = document.createElement("ul");
      statsList.className = "lt-stats";
      statsList.setAttribute("role", "status");
      statsList.setAttribute("aria-live", "polite");
      statsList.setAttribute("aria-label", "统计摘要");
      const logSection = document.createElement("div");
      logSection.className = "lt-log-section";
      const logNotice = document.createElement("p");
      logNotice.className = "lt-log-notice";
      logNotice.hidden = true;
      const messageList = document.createElement("ul");
      messageList.className = "lt-log-list";
      messageList.tabIndex = 0;
      messageList.setAttribute("role", "log");
      messageList.setAttribute("aria-live", "polite");
      messageList.setAttribute("aria-atomic", "false");
      messageList.setAttribute("aria-label", "操作日志");
      logSection.appendChild(logNotice);
      logSection.appendChild(messageList);
      body.appendChild(actions);
      body.appendChild(speedControl);
      body.appendChild(settingsContainer);
      body.appendChild(progressContainer);
      body.appendChild(confirmContainer);
      body.appendChild(statsList);
      body.appendChild(logSection);
      panel.appendChild(header);
      panel.appendChild(body);
      shadowRoot.appendChild(styleEl);
      shadowRoot.appendChild(panel);
      return {
        host,
        shadowRoot,
        container: panel,
        panel,
        titleEl,
        settingsButton,
        collapseButton,
        clearButton,
        button,
        cancelButton,
        speedGroup,
        speedButtons,
        settingsContainer,
        opacityRange,
        opacityValueEl,
        opacityPresetButtons,
        hoverRestoreCheckbox,
        collapsedCheckbox,
        sizeButtons,
        claimSpeedButtons,
        abandonSpeedButtons,
        settingsResetButton,
        settingsCloseButton,
        progressContainer,
        progressBar,
        progressFill,
        progressLabel,
        progressText,
        confirmContainer,
        confirmTitle,
        confirmMessage,
        confirmOkButton,
        confirmCancelButton,
        statsList,
        logNotice,
        messageList
      };
    }
static createMessageItem(text, level = "info", animated = false) {
      const li = document.createElement("li");
      li.className = animated ? `lt-log-item lt-log-item--${level} lt-log-item--animated` : `lt-log-item lt-log-item--${level}`;
      li.textContent = text;
      return li;
    }
  }
  class ButtonAnimator {
    static timers = new WeakMap();
static animate(event) {
      const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : event.target instanceof HTMLElement ? event.target : null;
      if (!target)
        return;
      ButtonAnimator.cancel(target);
      void target.offsetWidth;
      target.classList.add(ANIMATE_CLASS);
      const timer = window.setTimeout(() => {
        target.classList.remove(ANIMATE_CLASS);
        ButtonAnimator.timers.delete(target);
      }, ANIMATION_DURATION_MS);
      ButtonAnimator.timers.set(target, timer);
    }
static cancel(element) {
      const existingTimer = ButtonAnimator.timers.get(element);
      if (existingTimer !== void 0) {
        clearTimeout(existingTimer);
        ButtonAnimator.timers.delete(element);
      }
      element.classList.remove(ANIMATE_CLASS);
    }
  }
  const ROUTES = [
    {
      name: "猫站领种",
      hostnames: SITE_DOMAINS.PTER,
      pathnames: ["/getusertorrentlist.php", "/userdetails.php"],
      buttonText: "一键认领",
      action: "claimPter",
      userIdParams: ["userid", "id"]
    },
    {
      name: "春天站领种",
      hostnames: [SITE_DOMAINS.SPRING_SUNDAY],
      pathnames: ["/userdetails.php"],
      buttonText: "一键认领",
      action: "claimSpring",
      userIdParams: ["id"]
    },
    {
      name: "通用站点领种",
      pathnames: ["/userdetails.php"],
      buttonText: "一键认领",
      action: "claim",
      userIdParams: ["id"]
    },
    {
      name: "通用站点弃种",
      pathnames: ["/claim.php"],
      buttonText: "一键弃种",
      initMessage: "放弃本人没在做种的种子",
      action: "abandon",
      userIdParams: ["uid", "id"],
      danger: true
    }
  ];
  function parseHttpUrl(href) {
    if (!href) {
      return null;
    }
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  function normalizePathname(pathname) {
    const lower = pathname.toLowerCase();
    return lower.length > 1 ? lower.replace(/\/+$/, "") : lower;
  }
  function matchesHostname(hostname, allowedHosts) {
    const normalizedHost = hostname.toLowerCase();
    return allowedHosts.some((domain) => {
      const normalizedDomain = domain.toLowerCase();
      return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
    });
  }
  function matchRoute(href) {
    const url = parseHttpUrl(href);
    if (!url) {
      return null;
    }
    const pathname = normalizePathname(url.pathname);
    for (const route of ROUTES) {
      if (route.hostnames && !matchesHostname(url.hostname, route.hostnames)) {
        continue;
      }
      const pathMatched = route.pathnames.some(
        (candidate) => normalizePathname(candidate) === pathname
      );
      if (pathMatched) {
        return route;
      }
    }
    return null;
  }
  function extractUserId(href, route) {
    const url = parseHttpUrl(href);
    if (!url) {
      return "";
    }
    for (const param of route.userIdParams) {
      const value = getvl(param, url.search).trim();
      if (value) {
        return value;
      }
    }
    return "";
  }
  const ROOT_SELECTOR = '[data-led-torrent-root="true"]';
  const SETTINGS_STORAGE_KEY = "led-torrent:settings:v1";
  const LEGACY_CLAIM_SPEED_KEY = "led-torrent:speed-mode:claim";
  const LEGACY_ABANDON_SPEED_KEY = "led-torrent:speed-mode:abandon";
  const LEGACY_COLLAPSED_KEY = "led-torrent:panel-collapsed";
  const LEGACY_OPACITY_KEY = "led-torrent:panel-opacity";
  const LEGACY_OPACITY_MAP = {
    solid: 100,
    medium: 65,
    low: 35
  };
  let activeUI = null;
  let menuRegistered = false;
  function loadUnifiedSettings() {
    const stored = getPersistedValue(SETTINGS_STORAGE_KEY, null);
    if (stored !== null && typeof stored === "object") {
      return normalizeUserSettings(stored);
    }
    const legacyOpacity = getPersistedValue(LEGACY_OPACITY_KEY, void 0);
    const mappedOpacity = typeof legacyOpacity === "string" && legacyOpacity in LEGACY_OPACITY_MAP ? LEGACY_OPACITY_MAP[legacyOpacity] : typeof legacyOpacity === "number" ? legacyOpacity : DEFAULT_USER_SETTINGS.opacity;
    return normalizeUserSettings({
      collapsed: getPersistedValue(LEGACY_COLLAPSED_KEY, DEFAULT_USER_SETTINGS.collapsed),
      opacity: mappedOpacity,
      claimSpeedMode: getPersistedValue(LEGACY_CLAIM_SPEED_KEY, DEFAULT_USER_SETTINGS.claimSpeedMode),
      abandonSpeedMode: getPersistedValue(LEGACY_ABANDON_SPEED_KEY, DEFAULT_USER_SETTINGS.abandonSpeedMode)
    });
  }
  function saveUnifiedSettings(settings) {
    setPersistedValue(SETTINGS_STORAGE_KEY, settings);
  }
  function ensureMenuRegistered() {
    if (menuRegistered) {
      return;
    }
    registerMenuCommand("⚙️ LED Torrent 统一设置", () => {
      activeUI?.openSettings();
    });
    menuRegistered = true;
  }
  function formatProfileHint(mode) {
    const profile = SPEED_PROFILES[mode];
    return `${profile.label}节奏（${profile.maxConcurrency} 并发 · 拟人防风控）`;
  }
  function getClaimAdapter(action) {
    switch (action) {
      case "claimPter":
        return pterAdapter;
      case "claimSpring":
        return springAdapter;
      case "claim":
        return commonAdapter;
    }
  }
  function attachCancelHandler(ui, controller) {
    ui.setOnCancel(() => {
      ui.setStatus("cancelling", "正在停止...");
      controller.abort();
    });
  }
  async function runAbandonFlow(userId, route, ui, controller) {
    const { signal } = controller;
    const startConfirmed = await ui.requestConfirm({
      title: "确认执行一键弃种？",
      message: "将先扫描当前做种列表，再对比认领记录筛选未在做种的种子（不会立即弃种）。",
      confirmText: "开始扫描",
      cancelText: "取消",
      danger: true
    });
    if (!startConfirmed) {
      ui.addMessage("已取消弃种", "info");
      ui.flush();
      ui.setStatus("idle", route.buttonText);
      return;
    }
    attachCancelHandler(ui, controller);
    ui.setStatus("loading", "正在扫描做种列表...");
    const seedingResult = await commonAdapter.loadUserTorrents(userId, {
      signal,
      onPageProgress: (page) => {
        ui.updateButton(`正在扫描做种第 ${page} 页...`);
      }
    });
    const seedingClaimedSet = new Set(seedingResult.claimedIds);
    ui.addMessage(
      `做种列表扫描完成：已认领 ${seedingClaimedSet.size} 个（共 ${seedingResult.pagesLoaded} 页）`,
      "info"
    );
    ui.flush();
    ui.setStatus("loading", "正在扫描认领记录...");
    const abandonClaimIds = await commonAdapter.loadAbandonCandidates(userId, seedingClaimedSet, {
      signal,
      onPageProgress: (page) => {
        ui.updateButton(`正在扫描认领记录第 ${page} 页...`);
      }
    });
    if (abandonClaimIds.length === 0) {
      ui.addMessage("没有检测到未在做种的认领记录", "success");
      ui.flush();
      ui.setStatus("success", "无待弃种子");
      return;
    }
    ui.addMessage(`检测到 ${abandonClaimIds.length} 个未在做种的认领记录`, "warning");
    ui.flush();
    ui.setOnCancel(null);
    const abandonConfirmed = await ui.requestConfirm({
      title: "二次确认放弃领种",
      message: `检测到 ${abandonClaimIds.length} 个未在做种状态的认领记录，确认全部放弃吗？此操作不可撤销。`,
      confirmText: `确认放弃 (${abandonClaimIds.length})`,
      cancelText: "取消",
      danger: true
    });
    if (!abandonConfirmed) {
      ui.addMessage("已取消弃种", "info");
      ui.flush();
      ui.setStatus("idle", route.buttonText);
      return;
    }
    const speedMode = ui.getSpeedMode();
    attachCancelHandler(ui, controller);
    ui.setStatus("running", "正在批量弃种...");
    ui.addMessage(`开始批量弃种：${formatProfileHint(speedMode)}`, "info");
    ui.flush();
    const summary = await commonAdapter.abandonTorrents(abandonClaimIds, ui, { signal, speedMode });
    if (summary.aborted) {
      ui.addMessage(`已取消弃种（已完成 ${summary.completed} / ${summary.total}）`, "warning");
      ui.flush();
      ui.setStatus("cancelled", "已取消，点击重试");
    } else {
      ui.addMessage(`一键弃种完成（共 ${summary.total} 个）`, "success");
      ui.flush();
      ui.setStatus("success", "操作完成，刷新查看");
    }
  }
  async function runClaimFlow(userId, action, ui, controller) {
    const { signal } = controller;
    const adapter = getClaimAdapter(action);
    attachCancelHandler(ui, controller);
    ui.setStatus("loading", "正在扫描做种列表...");
    const loadResult = await adapter.loadUserTorrents(userId, {
      signal,
      onPageProgress: (page) => {
        ui.updateButton(`正在扫描第 ${page} 页...`);
      }
    });
    ui.addMessage(
      `扫描完成：可认领 ${loadResult.claimableIds.length} 个，已认领 ${loadResult.claimedIds.length} 个（共 ${loadResult.pagesLoaded} 页）`,
      "info"
    );
    ui.flush();
    if (loadResult.claimableIds.length === 0) {
      ui.addMessage("没有可认领的种子（或当前站点暂不支持）", "info");
      ui.flush();
      ui.setStatus("success", "无待认领种子");
      return;
    }
    const speedMode = ui.getSpeedMode();
    ui.setStatus("running", "正在批量认领...");
    ui.addMessage(`开始批量认领：${formatProfileHint(speedMode)}`, "info");
    ui.flush();
    const summary = await adapter.handleLedTorrent(loadResult.claimableIds, ui, { signal, speedMode });
    if (summary.aborted) {
      ui.addMessage(`已取消认领（已完成 ${summary.completed} / ${summary.total}）`, "warning");
      ui.flush();
      ui.setStatus("cancelled", "已取消，点击重试");
    } else {
      ui.addMessage(`一键认领完成（共 ${summary.total} 个）`, "success");
      ui.flush();
      ui.setStatus("success", "操作完成，刷新查看");
    }
  }
  function initApp(href = globalThis.location?.href ?? "") {
    const route = matchRoute(href);
    if (!route) {
      return null;
    }
    if (!document.body || document.querySelector(ROOT_SELECTOR)) {
      return null;
    }
    const elements = UICreator.createPanel();
    const ui = new UIManager(elements);
    const button = ui.getButton();
    const applySpeedFromSettings = (settings) => {
      ui.setSpeedMode(route.action === "abandon" ? settings.abandonSpeedMode : settings.claimSpeedMode);
    };
    const initialSettings = loadUnifiedSettings();
    ui.setTitle(route.name);
    ui.applySettings(initialSettings);
    applySpeedFromSettings(initialSettings);
    ui.onSettingsChange((nextSettings) => {
      saveUnifiedSettings(nextSettings);
      applySpeedFromSettings(nextSettings);
    });
    ui.onSpeedModeChange((mode) => {
      const current = ui.getSettings();
      const updated = route.action === "abandon" ? { ...current, abandonSpeedMode: mode } : { ...current, claimSpeedMode: mode };
      ui.applySettings(updated);
      saveUnifiedSettings(updated);
    });
    const stopWatchingSettings = watchPersistedValue(SETTINGS_STORAGE_KEY, (rawValue) => {
      const synced = normalizeUserSettings(rawValue);
      ui.applySettings(synced);
      applySpeedFromSettings(synced);
    });
    activeUI = ui;
    ensureMenuRegistered();
    ui.onDestroy(() => {
      stopWatchingSettings();
      if (activeUI === ui) {
        activeUI = null;
      }
    });
    ui.setStatus("idle", route.buttonText);
    if (route.danger) {
      button.classList.add("lt-btn--danger");
    }
    if (route.initMessage) {
      ui.addMessage(route.initMessage, "info");
      ui.flush();
    }
    let running = false;
    button.addEventListener("click", async (event) => {
      if (running) {
        event.preventDefault();
        return;
      }
      ButtonAnimator.animate(event);
      const userId = extractUserId(href, route);
      if (!isValidNumericId(userId)) {
        ui.addMessage("未检测到有效的数字用户 ID，无法执行操作", "error");
        ui.flush();
        ui.setStatus("error", "参数无效");
        return;
      }
      running = true;
      const controller = new AbortController();
      try {
        if (route.action === "abandon") {
          await runAbandonFlow(userId, route, ui, controller);
        } else {
          await runClaimFlow(userId, route.action, ui, controller);
        }
      } catch (error) {
        if (isAbortError(error)) {
          ui.addMessage("操作已取消", "warning");
          ui.flush();
          ui.setStatus("cancelled", "已取消，点击重试");
        } else {
          console.error("[LED Torrent] Action failed:", error);
          ui.addMessage(`执行失败：${getErrorMessage(error)}`, "error");
          ui.flush();
          ui.setStatus("error", "执行失败，点击重试");
        }
      } finally {
        running = false;
        ui.setOnCancel(null);
      }
    });
    document.body.appendChild(ui.getHost());
    return ui;
  }
  function bootstrap() {
    try {
      initApp();
    } catch (error) {
      console.error("[LED Torrent] Failed to initialize:", error);
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }

})();