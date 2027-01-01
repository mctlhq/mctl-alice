// Shared by mctl-alice web pages. i18n and MCP URL utilities.
(function () {
  var root = document.documentElement;

  // ── Dynamic MCP endpoint URL based on current host ──────────────────────
  var origin = window.location.origin;
  var mcpUrl = origin + "/mcp";
  var sseUrl = origin + "/sse";

  function updateUrls() {
    var targetMcp = document.getElementById("mcp-url");
    if (targetMcp) targetMcp.textContent = mcpUrl;

    Array.prototype.forEach.call(document.querySelectorAll(".mcp-url-slot"), function (slot) {
      slot.textContent = mcpUrl;
    });

    Array.prototype.forEach.call(document.querySelectorAll(".sse-url-slot"), function (slot) {
      slot.textContent = sseUrl;
    });
  }
  updateUrls();

  // Optional, first-party attribution. Never copy a URL, search term or ID.
  var guide = document.getElementById("guide-attribution");
  // Best-effort aggregate events, not a unique-user funnel. Dispatch each
  // action immediately, even if an earlier POST is pending during navigation.
  // Never replay an ambiguous delivery or persist identifiers for retries.
  var consentRevision = 0;
  function sharedRevision(advance, baseline) {
    try {
      var value = window.localStorage.getItem(revisionKey);
      if (advance) {
        var next = baseline + ":" + crypto.randomUUID();
        window.localStorage.setItem(revisionKey, next);
        if (window.localStorage.getItem(revisionKey) !== next) return null;
        return next;
      }
      // A new withdrawal invalidates a grant even if a tab died between
      // reserving it and publishing its cookie.
      return value && value.startsWith(withdrawalVersion() + ":") ? value : null;
    } catch (_) { return null; }
  }
  function readGuideCookie() {
    return document.cookie.split(/;\s*/).find(function (entry) {
      return /^__Host-alice_guide_v2=(en|ru)-(google|other|unknown)\.[a-f0-9-]{36}$/.test(entry);
    });
  }
  function activeGuideCookie() {
    try { return readGuideCookie(); } catch (_) { return undefined; }
  }
  var viewAttempted = false;
  async function countGuideStep(step, original) {
    if (!guide || !consent || !consent.checked || !window.fetch || withdrawn ||
        !sharedRevision(false) || !activeGuideCookie()) return;
    if (step === "view" && viewAttempted) return;
    try {
      var expected = original || sharedRevision(false);
      await locks.request(revisionKey, { mode: "shared" }, function (lock) {
        if (!lock || !expected || withdrawn || !consent.checked || !activeGuideCookie() ||
            sharedRevision(false) !== expected) return;
        // Multiple sync events can enqueue views while a grant is changing.
        // Only consume the one attempt after revalidation, at dispatch.
        if (step === "view" && viewAttempted) return;
        var controller = new AbortController();
        var timeout = setTimeout(function () { controller.abort(); }, 750);
        try {
          if (stopped() || !activeGuideCookie() || sharedRevision(false) !== expected) {
            clearTimeout(timeout);
            return;
          }
          if (step === "view") viewAttempted = true;
          // Hold the shared lock through dispatch only. A hung response
          // must never hold up an exclusive withdrawal.
          void window.fetch("/guide-event", {
            method: "POST", headers: { "X-Guide-Step": step },
            referrerPolicy: "origin", credentials: "same-origin", signal: controller.signal
          }).catch(function () {}).finally(function () { clearTimeout(timeout); });
        } catch (_) { clearTimeout(timeout); }
      });
    } catch (_) { /* Delivery is optional. Never block setup. */ }
  }
  // The previous 30-minute consent covered registration only. An older
  // cached guide must never opt a visitor into the new event collection.
  if (guide && guide.dataset.consentVersion === "2" && origin === "https://alice.mctl.ai") {
    var consent = guide.querySelector("input");
    var source = "unknown";
    try {
      var ref = new URL(document.referrer);
      if (ref.origin !== origin) {
        source = /^(www\.)?google\.(com|ru)$/.test(ref.hostname) ? "google" : "other";
      }
    } catch (_) { /* no usable referrer */ }
    var revisionKey = "alice-guide-consent-revision";
    // Independent of the grant, so a later withdrawal cannot be overwritten
    // by an opt-in that has started reading cookies but not yet reserved.
    var withdrawalKey = "alice-withdrawal";
    // A queued opt-in is not an active grant. Cancel just that reservation
    // synchronously, without modifying a reader's locked grant revision.
    var reservationKey = "alice-guide-grant-intent";
    function withdrawalVersion() {
      try {
        var fallback = document.cookie.split(/;\s*/).find(function (entry) { return entry.startsWith("__Host-alice_retry=!"); });
        var local = window.localStorage.getItem(withdrawalKey) || "";
        return fallback ? local + "~" + fallback.split("=")[1] : local;
      }
      catch (_) { return null; }
    }
    var pendingName = "__Host-alice_guide_pending=";
    function pendingGrant() {
      return document.cookie.split(/;\s*/).find(function (entry) {
        return /^__Host-alice_guide_pending=[a-f0-9-]{36}$/.test(entry);
      })?.split("=")[1];
    }
    var stopName = "__Host-alice_guide_stop=";
    function stopped() {
      return !!pendingGrant() || document.cookie.split(/;\s*/).some(function (entry) { return entry === stopName + "1"; });
    }
    // This value cancels browser grants only. An account's state must
    // never be inferred from a browser receipt, cookie expiry or another login.
    var latestWithdrawal = 0;
    var withdrawalPending = false;
    var withdrawingVersion = null;
    var confirmedWithdrawal = null;
    var previousWithdrawal = false;
    function markWithdrawal() {
      try {
        // Reserve less storage than the removed grant. Replacing an existing
        // marker never needs a larger slot, even at quota.
        var value = "!" + crypto.randomUUID().slice(0, 16);
        window.localStorage.setItem(withdrawalKey, value);
        var written = withdrawalVersion();
        return written && written.split("~")[0] === value ? written : null;
      } catch (_) {
        // Invalidate previously queued grants even when localStorage is full.
        try {
          if (value) {
            // Write before reading localStorage: both its getter and
            // setter can throw while the cookie jar remains writable.
            document.cookie = "__Host-alice_retry=" + value + "; Max-Age=2592000; Path=/; Secure; SameSite=Lax";
            var stored = withdrawalVersion();
            if (stored && stored.endsWith("~" + value)) return stored;
          }
        } catch (_) {}
        return null;
      }
    }
    var withdrawn = false;
    var blockedMarker;
    var blockedGrant;
    var warning = document.getElementById("guide-withdraw-warning");
    var retryText = warning && warning.textContent;
    var accountMismatch = false;
    var accountRetryText = document.documentElement.lang === "ru"
      ? "Аккаунт сменился или сессия устарела. После повторного входа проверьте, что открыт исходный аккаунт, и нажмите «Отозвать для текущего аккаунта». Обычный повтор действует только для прежней сессии."
      : "Account or session changed. After signing back in, verify the original account and choose “Withdraw for the current account”. A normal retry only applies to the previous session.";
    var retry = document.getElementById("guide-withdraw-retry");
    var withdrawalStatus = document.getElementById("guide-withdraw-status");
    var locks = window.navigator && window.navigator.locks;
    var cookieName = "__Host-alice_guide_v2=";
    var accountState = document.getElementById("guide-account-state");
    var accountRevision = 0;
    var accountSnapshot;
    var retrySnapshot;
    var currentWithdrawal = document.getElementById("guide-withdraw-current");
    var statusExpiry;
    var refreshButton = document.getElementById("guide-status-refresh");
    if (refreshButton) refreshButton.addEventListener("click", refreshAccount);
    function invalidateAccount() {
      accountRevision++;
      // Expire the displayed text only. The opaque binding remains safe
      // across blur and slow status reads: another session cannot use it.
      clearTimeout(statusExpiry);
      if (accountState) accountState.textContent = fallbackMessage;
    }
    window.addEventListener("pagehide", invalidateAccount);
    window.addEventListener("blur", invalidateAccount);
    var fallbackMessage = accountState && accountState.textContent;
    async function refreshAccount() {
      if (!accountState) return;
      invalidateAccount();
      var read = accountRevision;
      syncConsent();
      var controller = new AbortController();
      var timeout = setTimeout(function () { controller.abort(); }, 3000);
      try {
        var response = await window.fetch("/guide-status", {
          method: "POST", headers: { "X-Guide-Step": "status" }, cache: "no-store",
          credentials: "same-origin", referrerPolicy: "origin", signal: controller.signal
        });
        if (read !== accountRevision) return;
        const binding = response.headers?.get("X-Guide-Account");
        if (response.status !== 204) {
          if (binding) accountSnapshot = binding;
          syncConsent();
          return;
        }
        var status = response.headers.get("X-Guide-Status");
        accountSnapshot = binding;
        // Status checks never retarget a pending retry.
        var ru = document.documentElement.lang === "ru";
        // The session is HttpOnly and can change in another tab. This
        // snapshot expires without polling or identifying the account.
        if (status === "active") accountState.textContent = ru
          ? "При проверке источник регистрации был сохранён. Для удаления отзовите согласие в том же аккаунте."
          : "A registration source was present at the last check. Withdraw consent in that account to remove it.";
        if (status === "revoked") accountState.textContent = ru
          ? "На момент проверки источник регистрации был удалён. Если вы сменили аккаунт, проверьте статус снова."
          : "At the last check, attribution was cleared. Check again if you switched accounts.";
        if (status === "signed-out") accountState.textContent = ru
          ? "На момент проверки вы не вошли в аккаунт."
          : "You were signed out at the last check.";
        if (status === "none") accountState.textContent = ru
          ? "На момент проверки источник регистрации не был указан."
          : "No registration source was recorded at the last check.";
        statusExpiry = setTimeout(function () {
          if (read === accountRevision) { invalidateAccount(); syncConsent(); }
        }, 15000);
        syncConsent();
      } catch (_) { /* Keep explicit retry guidance if state cannot be read. */ }
      finally { clearTimeout(timeout); }
    }
    function syncConsent() {
      if (currentWithdrawal) currentWithdrawal.hidden = !(accountMismatch && accountSnapshot && accountSnapshot !== "browser");
      try {
        var version = withdrawalVersion();
        if (version === null) throw Error("Consent storage unavailable");
        if (withdrawalPending && version && version !== withdrawingVersion) {
          // Another tab superseded this attempt. Its new consent state
          // controls the checkbox, but never confirms our account removal.
          previousWithdrawal = true;
          withdrawalPending = false;
        }
        var storedGrant = window.localStorage.getItem(revisionKey);
        var current = storedGrant && storedGrant.startsWith(version + ":") ? storedGrant : null;
        var active = activeGuideCookie()?.split(".")[1];
        if (current && current !== blockedMarker && active && active !== blockedGrant && !stopped()) {
          // A browser grant from another tab does not retarget a retry.
          if (withdrawn) accountMismatch = false;
          if (withdrawalPending) previousWithdrawal = true;
          withdrawalPending = false;
          withdrawn = false;
        }
        var cookiePresent = document.cookie.split(/;\s*/).some(function (entry) {
          return /^__Host-alice_guide_v2=(en|ru)-(google|other|unknown)\.[a-f0-9-]{36}$/.test(entry);
        });
        if (withdrawalStatus && (withdrawalPending || storedGrant || cookiePresent || version !== confirmedWithdrawal)) {
          withdrawalStatus.hidden = true;
        }
        consent.checked = !withdrawalPending && !withdrawn && !!current && cookiePresent && !stopped();
        consent.indeterminate = cookiePresent && !consent.checked;
        if (warning) {
          // A different session can never verify a previous withdrawal.
          // Retain neutral guidance across reloads without persisting an
          // account identifier or claiming that an earlier attempt failed.
          var history = previousWithdrawal || (version && version !== confirmedWithdrawal);
          var failure = withdrawalPending || pendingGrant() || (cookiePresent && !consent.checked);
          warning.hidden = !accountMismatch && !failure && !history;
          warning.textContent = accountMismatch ? accountRetryText : failure || !history ? retryText : document.documentElement.lang === "ru"
            ? "В этом браузере ранее отзывали согласие. Если отзыв не был подтверждён, войдите в исходный аккаунт и повторите его. Проверка другого аккаунта не подтверждает удаление."
            : "Withdrawal was requested here before. If unconfirmed, sign in to the original account and retry. Checking another account cannot confirm removal.";
        }

        guide.hidden = false;
        consent.disabled = withdrawalPending || !!pendingGrant() || (!consent.checked && (!locks || cookiePresent));
        countGuideStep("view");
      } catch (_) {
        consent.checked = false;
        if (withdrawalStatus) withdrawalStatus.hidden = true;
        // A read failure cannot prove withdrawal. Keep the removal action
        // available even on the first render of an already opted-in guide.
        guide.hidden = false;
        consent.disabled = true;
        consent.indeterminate = true;
        if (warning) { warning.textContent = accountMismatch ? accountRetryText : retryText; warning.hidden = false; }
      }
    }
    syncConsent();
    function refreshGuide() {
      var refresh = refreshAccount();
      syncConsent();
      return refresh;
    }
    window.addEventListener("pageshow", refreshGuide);
    window.addEventListener("focus", refreshGuide);
    // Synchronously compare a fresh local revision across tabs. Storage
    // notifications alone can arrive after the clipboard promise resolves.
    // Never send the revision or store any source, URL or timestamps.
    window.addEventListener("storage", function (event) {
      if (event.key === revisionKey || event.key === withdrawalKey || event.key === null) {
        consentRevision++;
        syncConsent();
      }
    });
    var updates;
    try {
      if (window.BroadcastChannel) {
        updates = new window.BroadcastChannel(revisionKey);
        updates.onmessage = refreshGuide;
      }
    } catch (_) { /* Storage events still refresh the checkbox. */ }
    // Even without storage notifications (e.g. quota errors) reflect a
    // withdrawal in another visible window, including split-screen use.
    // Cookie expiry itself never triggers a cross-tab notification.
    if (window.setInterval) window.setInterval(function () {
      if (!document.hidden) syncConsent();
    }, 1500);
    window.addEventListener("pagehide", function () { consentRevision++; });
    async function withdrawGuide() {
      withdrawn = true;
      accountMismatch = false;
      var snapshot = retrySnapshot || accountSnapshot || "browser";
      retrySnapshot = snapshot;
      invalidateAccount();
      // Cancel both prior states before publishing the new baseline. A
      // subsequent opt-in under that baseline owns its own reservation.
      previousWithdrawal = previousWithdrawal || !!withdrawalVersion() || withdrawalPending;
      try { window.localStorage.removeItem(reservationKey); } catch (_) {}
      try { window.localStorage.removeItem(revisionKey); } catch (_) {}
      // Remember the pre-withdrawal target before another tab can
      // publish under the new baseline. A failed read is never absence.
      var originalGrant;
      var originalRead = false;
      for (var read = 0; !originalRead && read < 2; read++) {
        try {
          originalGrant = readGuideCookie()?.split(".")[1] || pendingGrant();
          originalRead = true;
        } catch (_) { /* Retry before publishing a new baseline. */ }
      }
      var attempt = markWithdrawal();
      if (!attempt) attempt = markWithdrawal();
      var oldGrant;
      var capturedTarget = false;
      // Keep a revocation-only retry cookie if the keepalive fails or
      // this tab closes. The server never accepts it for attribution.
      var backedUp = false;
      try {
        // Read after cancellation to include a writer which completed
        // during the click. A newer revision, checked after reading the
        // cookie, belongs to a later opt-in and must survive.
        oldGrant = originalGrant;
        capturedTarget = originalRead;
        if (!oldGrant) {
          var captured = readGuideCookie()?.split(".")[1];
          var revision = window.localStorage.getItem(revisionKey);
          if (attempt && withdrawalVersion() === attempt && !revision) {
            oldGrant = captured || pendingGrant();
            capturedTarget = true;
          }
        }
      } catch (_) { /* An unreadable grant cannot confirm withdrawal. */ }
      function clearGrant(acknowledged) {
        // Two absent values do not identify a credential. In particular,
        // never expire a cookie which a new opt-in might be writing.
        if (!oldGrant) return;
        try {
          if (activeGuideCookie()?.split(".")[1] !== oldGrant) return;
          if (backedUp || acknowledged) document.cookie = cookieName + "; Max-Age=0; Path=/; Secure; SameSite=Lax";
          if (activeGuideCookie()) document.cookie = stopName + "1; Max-Age=1800; Path=/; Secure; SameSite=Lax";
        } catch (_) { /* Still withdraw from the account. */ }
      }
      blockedGrant = oldGrant;
      blockedMarker = attempt ? null : sharedRevision(false);
      consent.checked = false;
      var sequence = ++latestWithdrawal;
      function removeGrant() {
        if (sequence !== latestWithdrawal || (attempt && attempt !== withdrawalVersion())) return;
        try {
          var revision = window.localStorage.getItem(revisionKey);
          if (attempt && revision && revision.startsWith(attempt + ":")) return;
          window.localStorage.removeItem(revisionKey);
        } catch (_) { /* A matching captured cookie still needs removal. */ }
        try {
          if (!oldGrant || readGuideCookie()?.split(".")[1] !== oldGrant) return;
          if (!pendingGrant()) {
            document.cookie = pendingName + oldGrant + "; Max-Age=1800; Path=/; Secure; SameSite=Lax";
          }
          backedUp = pendingGrant() === oldGrant;
        } catch (_) { /* Keep the original until the server acknowledges. */ }
        clearGrant();
      }
      var removal;
      try {
        removal = locks ? locks.request(revisionKey, { mode: "exclusive" }, removeGrant) : removeGrant();
      } catch (_) { /* Preserve the cookie and dispatch account withdrawal. */ }
      function stillCurrent() {
        // An unreadable marker cannot prove this response belongs to the
        // current withdrawal, even if both reads failed in the same way.
        return attempt !== null && sequence === latestWithdrawal && attempt === withdrawalVersion();
      }
      withdrawingVersion = attempt;
      withdrawalPending = true;
      if (warning) warning.hidden = false;
      var controller = new AbortController();
      var timeout = setTimeout(function () { controller.abort(); }, 7000);
      try {
        // Dispatch keepalive in the click task. Wait for both the server
        // and the exclusive browser cleanup before confirming success.
        var response = window.fetch("/guide-event", {
          method: "POST", headers: { "X-Guide-Step": "withdraw", "X-Guide-Grant": oldGrant || "none", "X-Guide-Account": snapshot }, keepalive: true,
          referrerPolicy: "origin", credentials: "same-origin",
          signal: controller.signal
        });
        var result = (await Promise.all([response, removal]))[0];
        if (result.status === 409 && sequence === latestWithdrawal) accountMismatch = true;
        // An inconclusive snapshot permits account withdrawal only. Never
        // let a later ambient cookie pick the target or claim full success.
        if (!capturedTarget || !stillCurrent()) return;
        // Read the raw key here. The analytics helper intentionally treats
        // unreadable grants as absent, which cannot establish removal.
        if (result.status !== 204 || window.localStorage.getItem(revisionKey)) return;
        var scope = result.headers?.get("X-Guide-Withdrawal");
        if (scope !== "browser" && scope !== "account") return;
        function acknowledge() {
          if (!stillCurrent() || window.localStorage.getItem(revisionKey)) return;
          if (oldGrant && readGuideCookie()?.split(".")[1] === oldGrant) clearGrant(true);
          if (oldGrant && pendingGrant() === oldGrant) {
            document.cookie = pendingName + "; Max-Age=0; Path=/; Secure; SameSite=Lax";
          }
        }
        if (oldGrant) {
          if (locks) await locks.request(revisionKey, { mode: "exclusive" }, acknowledge);
          else acknowledge();
        }
        if (pendingGrant()) return;
        // A failed cookie read cannot confirm removal.
        var grantPresent = document.cookie.split(/;\s*/).some(function (c) {
          return c.startsWith(cookieName) && c !== cookieName;
        });
        if (grantPresent || !stillCurrent()) return;
        retrySnapshot = undefined;
        accountMismatch = false;
        confirmedWithdrawal = attempt;
        withdrawalPending = false;
        if (withdrawalStatus) {
          var account = scope === "account";
          withdrawalStatus.textContent = document.documentElement.lang === "ru"
            ? (account ? "Отзыв подтверждён для аккаунта, использованного при отправке запроса." : "Сбор в браузере остановлен. Для удаления источника из аккаунта войдите и повторите отзыв.")
            : (account ? "Withdrawal confirmed for the account used when the request was sent." : "Browser collection stopped. Sign in and withdraw again to remove account attribution.");
          withdrawalStatus.hidden = false;
        }
      } catch (_) { if (stillCurrent()) withdrawalPending = true; }
      finally {
        clearTimeout(timeout);
        if (sequence === latestWithdrawal && attempt === null) {
          // There is no reliable version to wait for. Retain retry guidance,
          // and let readable cookies and the live grant drive the controls.
          previousWithdrawal = true;
          withdrawalPending = false;
        }
      }
    }
    function changeConsent(requested) {
      var baseline = withdrawalVersion();
      consentRevision++;
      consent.disabled = true;
      if (withdrawalStatus) withdrawalStatus.hidden = true;
      if (!requested) {
        // Clear the local grant and dispatch keepalive before yielding. Closing
        // a tab must not strand withdrawal behind a queued Web Lock.
        var sent = withdrawGuide();
        return sent.finally(function () {
          void refreshAccount();
          if (updates) updates.postMessage("changed");
          syncConsent();
        });
      }
      // Reserve before queuing. Only the exclusive holder publishes. While
      // waiting, any withdrawal changes the captured baseline.
      if (!locks || baseline === null || withdrawalPending) return syncConsent();
      var requestRevision = consentRevision;
      try {
        var reservation = crypto.randomUUID();
        window.localStorage.setItem(reservationKey, reservation);
      } catch (_) { return syncConsent(); }
      function reserved() {
        try { return window.localStorage.getItem(reservationKey) === reservation; }
        catch (_) { return false; }
      }
      async function apply() {
        try {
          if (!reserved() || requestRevision !== consentRevision || activeGuideCookie() || pendingGrant() ||
              baseline !== withdrawalVersion()) return;
          var label = document.documentElement.lang + "-" + source;
          var controller = new AbortController();
          var timeout = setTimeout(function () { controller.abort(); }, 3000);
          try {
            var result = await window.fetch("/guide-event", {
              method: "POST", headers: { "X-Guide-Step": "grant", "X-Guide-Source": label },
              credentials: "same-origin", referrerPolicy: "origin", signal: controller.signal
            });
            var id = result.status === 204 && result.headers.get("X-Guide-Grant");
            if (!/^[a-f0-9-]{36}$/.test(id)) return;
            label += "." + id;
          } finally { clearTimeout(timeout); }
          if (!reserved() || baseline !== withdrawalVersion() || requestRevision !== consentRevision) return;
          var marker = sharedRevision(true, baseline);
          if (!marker || baseline !== withdrawalVersion() || marker !== sharedRevision(false)) return;
          if (stopped()) {
            document.cookie = stopName + "; Max-Age=0; Path=/; Secure; SameSite=Lax";
            if (stopped()) return;
          }
          if (!reserved() || baseline !== withdrawalVersion() || marker !== sharedRevision(false)) return;
          try {
            document.cookie = cookieName + label + "; Max-Age=1800; Path=/; Secure; SameSite=Lax";
          } catch (_) { /* Verify the actual grant below. */ }
          if (activeGuideCookie() === cookieName + label && marker === sharedRevision(false) && baseline === withdrawalVersion() && reserved()) {
            withdrawn = false;
            accountMismatch = false;
            // Browser consent never replaces a pending account target.
          } else {
            // Do not leave a stale cookie if a withdrawal raced with the write.
            var current = sharedRevision(false);
            if (marker === current) {
              try { window.localStorage.removeItem(revisionKey); } catch (_) {}
            }
            if (!current || current === marker) {
              try { document.cookie = cookieName + "; Max-Age=0; Path=/; Secure; SameSite=Lax"; } catch (_) {}
            }
          }
        } finally {
          // Keep one bounded intent slot until withdrawal or replacement.
          // A check followed by removal can erase a later tab's intent.
          if (updates) updates.postMessage("changed");
          syncConsent();
        }
      }
      // Serialize grants and browser cleanup. HTTP responses never set consent cookies.
      // Without Web Locks existing grants can be withdrawn but not created.
      return locks.request(revisionKey, apply).catch(function () {
        syncConsent();
      });
    }
    consent.addEventListener("change", function () { return changeConsent(consent.checked); });
    // No automatic retry: the browser may now be signed in to another
    // account. Let the visitor choose when to retry in the current session.
    if (currentWithdrawal) currentWithdrawal.addEventListener("click", function () {
      if (!accountMismatch || !accountSnapshot || accountSnapshot === "browser") return;
      retrySnapshot = accountSnapshot;
      return changeConsent(false);
    });
    if (retry) retry.addEventListener("click", function () { return changeConsent(false); });
  }

  // ── Copy URL button ─────────────────────────────────────────────────────
  var copy = document.getElementById("copy-url");
  if (consent) {
    document.addEventListener("copy", function (event) {
      if (!event.isTrusted || event.defaultPrevented || !consent || !consent.checked) return;
      var field = document.getElementById("mcp-url");
      var selection = window.getSelection();
      // Native copy exposes an intent only. Never read the clipboard or
      // attribute a partial selection or a copy from elsewhere on the page.
      if (field && selection && field.contains(selection.anchorNode) &&
          field.contains(selection.focusNode) && selection.toString() === mcpUrl) {
        countGuideStep("manual_copy");
      }
    });
  }
  var copyTimer = null;
  var help = document.getElementById("copy-help");
  var copyAttempt = 0;
  function resetCopyLabel() {
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = null;
    copy.textContent = document.documentElement.lang === "ru" ? "Скопировать" : "Copy";
  }
  function manualCopy() {
    if (help) help.hidden = false;
    var field = document.getElementById("mcp-url");
    if (field && window.getSelection) {
      var selection = window.getSelection();
      if (selection) selection.selectAllChildren(field);
    }
  }
  if (copy && (navigator.clipboard || help)) {
    copy.addEventListener("click", async function () {
      var attempt = ++copyAttempt;
      resetCopyLabel();
      try {
        var revision = consentRevision;
        var shared = consent && consent.checked ? sharedRevision(false) : null;
        var granted = shared !== null && activeGuideCookie();
        await navigator.clipboard.writeText(mcpUrl);
      } catch (_) {
        if (attempt === copyAttempt) manualCopy();
        return;
      }
      if (granted && revision === consentRevision && shared !== null &&
          granted === activeGuideCookie() && shared === sharedRevision(false)) countGuideStep("copy", shared);
      if (attempt !== copyAttempt) return;
      if (help) help.hidden = true;
      copy.textContent = document.documentElement.lang === "ru" ? "Готово!" : "Copied!";
      copyTimer = setTimeout(resetCopyLabel, 1600);
    });
  } else if (copy) {
    copy.hidden = true;
  }

  // ── Multi-language (i18n) ────────────────────────────────────────────────
  var translations = {
    en: {
      meta_title: "Alice MCP — Yandex Station & Smart Home Control | mctl-alice",
      meta_desc: "Hosted Model Context Protocol (MCP) server for Yandex Station and Alice smart home. Voice commands via text, music, volume, and TTS via Claude and Cursor.",
      nav_login: "Sign in with Yandex",
      nav_login_short: "Sign in",
      nav_cookie: "Quasar Cookie",
      nav_github: "GitHub",
      hero_eyebrow: "Model Context Protocol · Beta",
      hero_title: "Control your Yandex Station",
      hero_lead: "Ask Claude or ChatGPT to adjust the volume, pause music or run a smart home routine.",
      meta_og_image_alt: "mctl-alice: AI assistants for Alice speakers and Yandex Smart Home",
      jsonld_description: "Alice MCP: a Model Context Protocol server for Yandex Station speakers and smart home",
      hero_login_btn: "Log in with Yandex",
      features_title: "Capabilities",
      features_subtitle: "All key interaction scenarios with the Alice voice assistant available as standard MCP tools.",
      card_cmd_title: "Voice Command Simulation",
      card_cmd_desc: "Execute any command via text exactly as if spoken into the speaker's microphone: “Play jazz”, “What is the weather tomorrow”, “Turn off all lights”.",
      card_tts_title: "Arbitrary Speech (TTS)",
      card_tts_desc: "Vocalize arbitrary text through any chosen speaker. Ideal for voice notifications, reminders, morning briefings, and assistant answers.",
      card_vol_title: "Volume Control",
      card_vol_desc: "Precise volume adjustments from 1 to 10 for specific speakers, rooms, or default devices.",
      card_media_title: "Media Player Control",
      card_media_desc: "Pause, resume, stop playback, and jump to next or previous track in Yandex Music.",
      card_discovery_title: "Smart Home Discovery",
      card_discovery_desc: "Automatically discover all speakers, rooms, groups, and smart home appliances along with capability details.",
      card_scenarios_title: "Automation Scenarios",
      card_scenarios_desc: "Instantly trigger pre-configured Yandex Smart Home routines by name or ID (“Good Morning”, “Leaving Home”, “Movie Time”).",
      tools_title: "MCP Tools",
      tools_subtitle: "Set of tools exposed by the mctl-alice server. Your AI assistant invokes them automatically during conversation.",
      th_tool: "Tool",
      th_desc: "Purpose",
      th_params: "Parameters",
      th_action: "Action",
      badge_read: "read",
      badge_control: "control",
      badge_scenario: "routine",
      desc_devices: "List all speakers, rooms, and smart devices.",
      desc_cmd: "Execute voice command as text (direct speech simulation).",
      desc_say: "Synthesize arbitrary speech through the speaker (TTS messages).",
      desc_vol: "Set speaker volume from 1 to 10.",
      desc_media: "Media player control: play, pause, stop, next, prev.",
      desc_scenario: "Run smart home routine by name or ID.",
      prompts_title: "Sample Assistant Prompts",
      prompts_subtitle: "Once connected, converse naturally with your AI assistant using everyday language.",
      prompt_1: "<strong>“What Alice speakers do I have and in which rooms?”</strong> — assistant invokes <code>alice_list_devices</code> and lists their names and locations.",
      prompt_2: "<strong>“Play jazz on the living room speaker”</strong> — assistant simulates the voice command for the living room station via <code>alice_send_command</code>.",
      prompt_3: "<strong>“Set kitchen volume to 4”</strong> — <code>alice_set_volume</code> changes the volume on the target device.",
      prompt_4: "<strong>“Announce on the nursery speaker that dinner is ready”</strong> — <code>alice_say_phrase</code> vocalizes speech through the selected station.",
      prompt_5: "<strong>“Pause the music”</strong> — <code>alice_media_control</code> pauses current playback.",
      prompt_6: "<strong>“Trigger the Good Night routine”</strong> — <code>alice_trigger_scenario</code> activates the evening routine.",
      ecosystem_title: "Build more with MCTL",
      ecosystem_subtitle: "Connect more tools to your AI assistant.",
      ecosystem_telegram_title: "Telegram for AI assistants",
      ecosystem_telegram_desc: "Connect Telegram to Claude and ChatGPT through MCP to work with chats and messages.",
      setup_title: "Setup Guide",
      setup_subtitle: "Three simple steps to connect with your favorite AI clients.",
      setup_step1_title: "Add connector to your AI assistant:",
      setup_step1_endpoint_label: "Use the public endpoint:",
      setup_step1_claude: "• <strong>Claude.ai</strong>: go to <em>Customize → Connectors → “+” → Add custom connector</em>, paste URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code> (or SSE: <code class=\"sse-url-slot\">" + sseUrl + "</code>) and click <em>Add</em>.",
      setup_step1_chatgpt: "• <strong>ChatGPT</strong>: open <em>Plugins</em> (chatgpt.com/plugins), click <em>“+”</em> and choose to add a custom MCP server, enter URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code>. The server supports RFC 8414 &amp; OAuth 2.1 — ChatGPT will guide you through Yandex authorization.",
      setup_step2_title: "Log in with Yandex (OAuth):",
      setup_step2_desc: "When connecting via ChatGPT or Claude.ai, the Yandex login window opens automatically. You can also sign in ahead of time at <a href=\"/auth/login\">/auth/login</a> to link your smart home access token to your MCP session.",
      setup_step3_title: "Optional. Configure Quasar Cookie for dynamic TTS:",
      setup_step3_desc: "The official Yandex Smart Home API controls devices and runs scenarios. For text-to-speech (TTS) and arbitrary text commands, connect the unofficial Quasar API at <a href=\"/auth/cookie\">/auth/cookie</a>: it uses your Yandex web session.",
      faq_title: "Frequently Asked Questions",
      faq_q1: "Is it safe to connect smart home through mctl-alice?",
      faq_a1: "Sign-in uses OAuth 2.1 with PKCE. Yandex tokens are stored encrypted (AES-256-GCM), and AI client tokens only as hashes. Smart home devices are controlled through the official Yandex Smart Home API. Speech and text commands on speakers go through Quasar, an unofficial API used by the Yandex web interface. You connect it only if you choose to, and it can stop working without notice.",
      faq_q2: "Which Yandex Station models are supported?",
      faq_a2: "All current models are supported: Yandex Station Max, Station Midi, Station 2, Station Lite, Station Mini, Station Duo Max, as well as third-party hardware powered by Alice.",
      faq_q3: "What is the difference between IoT API and Quasar API?",
      faq_a3: "The Yandex Smart Home API is official and documented: it lists and controls devices, their state and scenarios. Quasar is an unofficial internal API used by the Yandex web interface. It needs your Yandex web session, and it is what powers text-to-speech (TTS) and text commands. Yandex does not support Quasar for third-party services, and the session grants broader access than OAuth, so connect it only if you need these features.",
      faq_q4: "Can I control smart home devices from other brands?",
      faq_a4: "Yes! Any device (lights, plugs, relays, robot vacuums, ACs) connected to your smart home in the 'Home with Alice' app can be controlled via command simulation and routines.",
      faq_q5: "How do I connect Alice to ChatGPT?",
      faq_a5: "In ChatGPT, open custom integrations (Plugins / Custom MCP) and enter the server address: <code>https://alice.mctl.ai/mcp</code>. Sign in with Yandex ID and grant access to your devices. Afterwards, ChatGPT can answer questions about your smart home and control it. Step-by-step instructions are in the <a href=\"/setup\">setup guide</a>.",
      faq_q6: "How do I connect a Yandex Station to ChatGPT to play spoken responses?",
      faq_a6: "To control speakers and play speech, connect the Quasar mode in your <a href=\"/account\">account area</a>. This allows ChatGPT to speak phrases through any Yandex Station via <code>alice_say_phrase</code> (TTS) or run voice commands via <code>alice_send_command</code>.",
      footer_part: "Independent project by MCTL, not affiliated with Yandex. Yandex, Alice and Yandex Station are trademarks of their owners.",
      nav_home: "Home",
      cookie_page_title: "mctl-alice — Quasar Cookie Setup",
      cookie_title: "mctl-alice — Quasar Setup (Dynamic Voice & Commands)",
      cookie_lead: "The official Yandex Smart Home API cannot speak arbitrary text (TTS) or run text commands on Alice speakers without pre-created scenarios.<br>Quasar is an unofficial API used by the Yandex web interface. It connects through your Yandex web session and unlocks speech synthesis and arbitrary commands on all your speakers. The session grants broader access than OAuth, and Yandex can change this API without notice.",
      cookie_instructions_title: "Setup Instructions:",
      cookie_step1: "Open <a href=\"https://yandex.ru/iot\" target=\"_blank\" rel=\"noopener\">yandex.ru/iot</a> or <a href=\"https://yandex.ru\" target=\"_blank\" rel=\"noopener\">yandex.ru</a> in your browser under your Yandex account.",
      cookie_step2: "Open Developer Tools (press <code>F12</code> or <code>Cmd + Option + I</code> on Mac).",
      cookie_step3: "Switch to <strong>Application</strong> (or <strong>Storage</strong>) → <strong>Cookies</strong> → <code>https://yandex.ru</code>.",
      cookie_step4: "Locate the row with cookie <code>Session_id</code> and copy its value (or copy the entire Cookie header string).",
      cookie_step5: "Paste into the input field below and click <strong>Save and verify</strong>.",
      cookie_label: "Cookie Value (Session_id):",
      cookie_placeholder: "Session_id=3:17... or Session_id value",
      cookie_btn_save: "Save and verify",
      cookie_btn_home: "Back to Home",
      cookie_qr_title: "Quick Setup via QR Code (Recommended)",
      cookie_qr_desc: "Scan the QR code with your phone camera or Yandex app. Your session will be configured automatically without searching for cookies.",
      cookie_qr_waiting: "Waiting for QR code scan...",
      cookie_qr_mobile_btn: "Open in Yandex App",
      cookie_qr_refresh: "Refresh QR code",
      cookie_qr_success: "Authorization successful! Quasar Cookie configured automatically.",
      cookie_qr_expired: "QR code expired. Click 'Refresh QR code'.",
      cookie_qr_start: "Show the sign-in QR code",
      cookie_qr_scope_title: "QR sign-in grants more than OAuth sign-in",
      cookie_qr_scope_desc: "OAuth gives the service access to the smart home API only. QR sign-in hands the service a web session cookie of your Yandex account (Session_id), which it uses for the unofficial Quasar API: speech synthesis and speaker commands. The cookie is stored encrypted until you disconnect Quasar or delete your account.",
      cookie_manual_toggle: "Or configure manually via DevTools...",
      callback_success_page_title: "mctl-alice — Authorization Successful",
      callback_success_title: "mctl-alice — Successful Sign In",
      callback_success_msg: "Your Yandex account is connected: mctl-alice can now access your Smart Home. Go back to your AI assistant and ask it, for example, to list your devices.",
      callback_speakers_found: "Discovered speakers:",
      callback_no_speakers: "No speakers found in smart home, but token was obtained and saved successfully.",
      callback_btn_home: "Go to Home",
      callback_btn_cookie: "Configure Quasar Cookie",
      callback_btn_retry: "Try again",
      callback_error_page_title: "mctl-alice — Authorization Error",
      callback_error_title: "mctl-alice — Authorization Error",
      callback_status_obtaining: "Obtaining token...",
      callback_status_connecting: "Token obtained. Connecting to speakers...",
      callback_status_connected: "Success! Smart home connected to mctl-alice.",
      callback_status_token_missing: "Token not found in redirect URL.",
      oauth_consent_title: "Authorize Application",
      oauth_consent_lead: "Application is requesting access to your Alice MCP server",
      oauth_app_name: "Application:",
      oauth_redirect_uri: "Redirect URI:",
      oauth_scopes_title: "Requested permissions:",
      oauth_scope_view: "View rooms, smart devices, sensors and their state",
      oauth_scope_control: "Control devices: turn on and off, lights, volume, media, run scenarios",
      oauth_scope_quasar: "Speakers: say a phrase or run a voice command (needs a connected Quasar cookie)",
      oauth_account_label: "Yandex account (the smart home you are granting access to):",
      oauth_account_switch: "Wrong account? Sign out on your <a href=\"/account\" target=\"_blank\" rel=\"noopener\">account page</a> and start connecting from your AI client again.",
      oauth_whole_home: "Access covers the whole home: every device, room, scenario and speaker of this Yandex account, including ones added later. You cannot pick individual devices.",
      oauth_retention_title: "What is stored",
      oauth_retention_tokens: "The app receives an MCP token valid for 30 days; we store only its SHA-256 hash.",
      oauth_retention_yandex: "Your Yandex tokens (and the Quasar cookie, if you connected it) are stored encrypted with AES-256-GCM until you delete your account.",
      oauth_retention_revoke: "You can revoke the app's access or delete your account at any time on your account page; backups are kept for about 14 days.",
      oauth_btn_approve: "Authorize Access",
      oauth_btn_deny: "Cancel",
      oauth_continue_title: "Returning to the application",
      oauth_continue_lead: "You are being sent back to the application. If nothing happens, use the button.",
      oauth_continue_link: "Continue",

      // Navigation & Footer
      nav_account: "Manage access",
      footer_account: "Account",
      footer_about: "About",
      footer_privacy: "Privacy",
      footer_terms: "Terms",
      footer_security: "Security",
      footer_support: "Support",
      nav_privacy: "Privacy",
      nav_terms: "Terms of Service",
      nav_security: "Security",
      nav_about: "About",

      // Account Dashboard
      account_title: "Account Dashboard",
      account_user_label: "User",
      account_logout_btn: "Log out",
      account_login_title: "mctl-alice Account Dashboard",
      account_login_desc: "Sign in with Yandex ID to manage AI assistant connections, speaker integration, and stored data.",
      btn_login_yandex: "Sign in with Yandex ID",
      account_status_label: "Status",
      account_quasar_title: "Voice Speaker Control (Quasar)",
      account_quasar_status_connected: "Connected (arbitrary phrases and commands enabled)",
      account_quasar_status_not_configured: "Not configured",
      account_quasar_disconnect_btn: "Disconnect Quasar",
      account_quasar_setup_btn: "Configure Quasar Cookie (QR)",
      account_mcp_title: "Connected AI Clients (MCP)",
      account_mcp_no_clients: "No active assistant connections (Claude, ChatGPT, Codex).",
      account_th_client: "Client",
      account_th_scope: "Permissions",
      account_th_connected: "Connected",
      account_th_action: "Action",
      account_btn_revoke: "Revoke",
      account_danger_title: "Danger Zone: Account Deletion",
      account_danger_desc: "You can completely delete all your account data from mctl-alice. All MCP tokens will be immediately revoked, and stored encrypted Yandex tokens, sessions, and proxy routines will be deleted.",
      account_delete_all_btn: "Delete all my data",
      account_btn_home: "← Back to Home",

      // About Page
      about_title: "About mctl-alice",
      about_subtitle: "Model Context Protocol (MCP) server and bridge connecting AI assistants to Yandex Smart Home and Alice speakers.",
      about_arch_title: "Architecture & Multi-Tenancy",
      about_arch_desc: "The service operates in multi-tenant mode. User credentials and upstream tokens are stored encrypted at-rest using AES-256-GCM with User ID bound as Additional Authenticated Data (AAD). That binding stops a ciphertext from one account being used under another. All accounts share one encryption key, so the service's code is what separates access between them.",
      about_operator_title: "Contacts",
      about_operator_desc: "<strong>Support:</strong> <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a><br><strong>Security:</strong> <a href=\"mailto:security@mctl.ai\">security@mctl.ai</a>",
      about_license_title: "Open Source",
      about_license_desc: "mctl-alice is open source software distributed under the Apache 2.0 license. You can deploy your own private instance on your own server or local network. Source code is available in the <a href=\"https://github.com/mctlhq/mctl-alice\" target=\"_blank\" rel=\"noopener\">GitHub repository</a>.",

      // Privacy Policy Page
      privacy_title: "Privacy Policy",
      privacy_version: "Updated 6 November 2026",
      privacy_sec1_title: "Data We Collect",
      privacy_sec1_desc: "<p>What we store, why, and for how long:</p><ul><li><strong>Account:</strong> Yandex UID, login and display name. Kept until you delete the account.</li><li><strong>Yandex access:</strong> Yandex OAuth access and refresh tokens and, if you connected Quasar, your Yandex web session cookie. Encrypted with AES-256-GCM, kept until you delete the account (the cookie until you disconnect Quasar).</li><li><strong>AI client access:</strong> client registrations (name and redirect addresses), authorization codes (valid for 5 minutes) and MCP tokens (valid for 30 days). Codes and tokens are stored only as SHA-256 hashes.</li><li><strong>Sign-in and sessions:</strong> the account page session (valid for 30 days, stored as a hash) and short-lived sign-in, consent and QR records (valid for 5–10 minutes). Expired codes, tokens, sessions and short-lived records are deleted within 6 hours.</li><li><strong>Call counter:</strong> the number of tool calls per day for each account, used for service statistics. Deleted with the account.</li><li><strong>Speaker scenarios:</strong> the ids of the <code>mctl-*</code> scenarios the service created in your Smart Home, so it can delete them when you disconnect.</li><li><strong>Device telemetry:</strong> not collected in the hosted service. Readings recorded before 21 October 2026 are deleted automatically 30 days after they were taken.</li><li><strong>Optional guide attribution.</strong> If you opt in, we count guide views, successful button copies, manual copy commands and OAuth starts in aggregate. The first-party consent cookie includes a random key for server-side revocation. The key expires within 30 minutes and is excluded from metrics. A random localStorage value synchronizes consent changes across tabs. It stays in your browser until withdrawal or site data removal and is never sent to us. A separate service cookie for up to 30 days keeps session checks and withdrawal available on shared IPs. It does not grant access to the account. A pending withdrawal cookie retains the revocation key for up to 30 minutes for manual retries. If cookie removal fails, a separate 30-minute opt-out cookie blocks attribution. If local storage is full, a 30-day fallback cookie cancels queued browser grants. A separate local withdrawal revision prevents queued grants from overriding a withdrawal and stays until site data is cleared. A sessionStorage copy used for the registration check may remain until the tab closes. On registration we store the guide language and referral category with your account to count registrations and first tool use. Sign in and choose Withdraw consent in the guide to clear the account source and prevent reattachment, even after the cookie expires. Otherwise it remains until account deletion.</li><li><strong>Website analytics:</strong> to count page views, the service uses a self-hosted Umami instance at <code>stats.mctl.ai</code>. Umami does not use cookies and does not store IP addresses in the clear: a session id is derived from the IP address and browser details, with a salt that changes monthly. It stores the page address, referrer, browser, operating system, device, screen size and language, plus the country, region and city derived from the IP address. Records are deleted after 2 years. This data is not shared with third parties.</li></ul><p>Data is stored in PostgreSQL on Hetzner servers in Germany. Daily backups are kept for 14 days in Cloudflare R2. Site traffic passes through Cloudflare. We do not sell data or share it with anyone other than these infrastructure providers and Yandex itself, whose API your requests go to.</p>",
      privacy_sec2_title: "Threat Model & Data Protection",
      privacy_sec2_desc: "<strong>Encryption At-Rest:</strong> All upstream credentials and cookies are encrypted with AES-256-GCM with the User ID used as Additional Authenticated Data (AAD), preventing cross-tenant substitution attacks.<br><br><strong>Architectural Disclosure:</strong> Under the MCP protocol architecture, our server acts as a trusted proxy between the AI client and the Yandex API. During a tool call, credentials are decrypted in volatile memory to make the outbound HTTPS request. We do not claim 'Zero-Knowledge', as any server-side proxy must process credentials in memory.",
      privacy_sec3_title: "Speaker Operations (Yandex Quasar)",
      privacy_sec3_desc: "To make a speaker say a phrase or run a command, the service creates one <code>mctl-*</code> scenario per speaker in your Smart Home and reuses it. The service deletes the scenarios when you disconnect Quasar or delete your account. If Yandex does not complete the deletion, a scenario stays in your Smart Home and you can remove it there. Phrase and command text is sent to Yandex and processed under the Yandex privacy policy.",
      privacy_sec4_title: "Right to Erasure",
      privacy_sec4_desc: "You can revoke AI client access and delete your account at any time on the <a href=\"/account\">Account</a> page. Deletion immediately removes the account, tokens, sessions and cookie from the live database and deletes the scenarios the service created in your Smart Home. Backups keep the data until they expire, about 14 days. To revoke the service on the Yandex side, use the app access settings of your Yandex ID.",
      privacy_sec5_title: "Who Operates the Service",
      privacy_sec5_desc: "The service is operated by Dmitrii Mashkov. Send questions about your data, and requests to delete or copy it, to <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.",

      // Terms of Service Page
      terms_title: "Terms of Service",
      terms_version: "Updated 6 November 2026",
      terms_sec1_title: "Service Status (Beta)",
      terms_sec1_desc: "The mctl-alice service is provided 'as is'. While we strive for high availability and reliability, we do not guarantee uninterrupted availability of third-party Yandex or AI provider APIs.",
      terms_sec2_title: "Responsibility for Physical Devices",
      terms_sec2_desc: "You bear full responsibility for actions performed by AI assistants in your smart home (switching heaters, appliances, sockets, locks). We strongly advise against controlling hazardous equipment without physical thermal fuses and automatic circuit breakers.",
      terms_sec3_title: "Fair Use & Rate Limits",
      terms_sec3_desc: "Use of the service for spam, DDoS attacks, vulnerability scanning, or unauthorized access attempts against other tenants is strictly prohibited. Security research that follows our Security Policy is the exception. Automated request limits (rate limiting) are enforced.",

      // Security Page
      security_title: "Security Policy & Vulnerability Disclosure",
      security_lead: "Vulnerability Disclosure Policy & Safe Harbor",
      security_sec1_title: "Security Researcher Safe Harbor",
      security_sec1_desc: "We welcome good-faith security research on mctl-alice and will not pursue legal action against researchers who follow these rules. Test only on accounts and devices you own. Do not access or change other people's data; if you come across it by accident, stop, tell us and delete it. Do not run denial-of-service attacks, spam or social engineering. Report the vulnerability to us and allow reasonable time for a fix before public disclosure. This promise covers our service only: it does not extend to systems of Yandex, Cloudflare or other companies, and we cannot authorize testing them.",
      security_sec2_title: "Contact Channel",
      security_sec2_desc: "For vulnerability disclosures, contact us at: <a href=\"mailto:security@mctl.ai\"><strong>security@mctl.ai</strong></a>.<br>We aim to respond to initial inquiries within 24 hours.",
      security_sec3_title: "Applied Security Controls",
      security_sec3_desc: "<li>Rigorous token encryption (AES-256-GCM) with ciphertext authentication.</li><li>SSRF protection when fetching OAuth client metadata: internal and reserved addresses are never requested.</li><li>Hardened HTTP headers: Content-Security-Policy, X-Frame-Options: DENY, HSTS.</li><li>Automated dependency vulnerability audits and continuous multi-tenant isolation testing.</li>",

      // Quasar Cookie Page Additions
      cookie_scenario_heading: "Privacy and command history:",
      cookie_scenario_disclosure: "Arbitrary text-to-speech (TTS) playback and voice commands via Quasar work by dynamically generating routines in your Yandex Smart Home. The command text and parameters are sent to Yandex servers and recorded in your account routine history. mctl-alice creates one mctl-* routine per speaker and reuses it. The service deletes the routines when you disconnect Quasar or delete your account. If Yandex does not complete the deletion, a routine stays in your Smart Home and you can remove it there.",
      cookie_scenario_ack: "I understand that Quasar commands are recorded in my Yandex routine history",
      // Site navigation, setup guide and 404
      skip_link: "Skip to content",
      nav_main_label: "Main navigation",
      nav_menu_label: "Menu",
      nav_close_menu: "Close menu",
      nav_mctl_menu: "MCTL menu",
      nav_apps: "Apps",
      nav_mctl_home: "MCTL home",
      nav_setup: "Setup guide",
      footer_setup: "Connect",
      hero_connect_btn: "Connect your assistant",
      setup_more_link: "How to connect Alice to ChatGPT or Claude: step-by-step guide →",
      setup_page_title: "How to connect Yandex Alice to ChatGPT and Claude via MCP | mctl-alice",
      setup_page_description: "Step by step: add the MCP URL in ChatGPT or Claude, sign in with Yandex ID, choose permissions and check the list of your Yandex Smart Home devices.",
      about_page_description: "About mctl-alice: independent open-source MCP server connecting Yandex Alice smart home to LLMs and AI assistants.",
      security_page_description: "Security architecture and authorization policy of mctl-alice: OAuth 2.1, PKCE, token encryption at rest, and granular permission boundaries.",
      setup_page_h1: "How to connect Alice and Yandex Station to ChatGPT or Claude",
      setup_page_lead: "mctl-alice is an independent MCP server: it connects Yandex Station and devices in Yandex Smart Home to ChatGPT or Claude. Add the server URL, sign in with Yandex ID and choose permissions. Once connected, the assistant can list devices and perform the actions you allow.",
      setup_prerequisites_title: "Before you connect",
      setup_prerequisites_desc: "You need a Yandex Station or devices already added to Yandex Smart Home, and access to the same Yandex account. Use ChatGPT, Claude or Codex with the ability to add a remote MCP server. The iot:view permission is enough to list devices. Quasar is not needed for this first check.",
      setup_check_title: "First check without controlling devices",
      setup_check_desc: "After signing in, ask the assistant: “Show my smart home devices.” It should call alice_list_devices and show the devices in your Yandex account. If the list is empty, check that you signed in to the account used by Yandex Smart Home and granted iot:view. Device control separately requires iot:control; speech and text commands on speakers require the optional Quasar connection.",
      setup_tested_title: "Tested clients",
      setup_tested_list: "<li><strong>ChatGPT</strong>: open <em>Plugins</em> (chatgpt.com/plugins), click <em>“+”</em>, choose to add a custom MCP server and paste the MCP URL. ChatGPT opens the Yandex ID sign-in for you.</li><li><strong>Claude</strong> (claude.ai and Claude Desktop): <em>Customize → Connectors → “+” → Add custom connector</em>, paste the MCP URL, click <em>Add</em>, then <em>Connect</em>.</li><li><strong>Codex</strong>: run the first command below in a terminal and Codex opens the Yandex ID sign-in for you. If no sign-in window opens, run the second one. The Codex IDE extension and the ChatGPT desktop app use the same configuration.</li>",
      setup_voice_faq_title: "Common question: does this replace Alice with ChatGPT?",
      setup_voice_faq_desc: "No, this service does not modify the speaker's firmware. The Yandex Station keeps working normally with Alice. Meanwhile, your external AI assistant (ChatGPT, Claude) can see your smart home devices and control them, and with Quasar connected it can send phrases for the speaker to say (TTS) and text commands.",
      setup_chatgpt_faq_title: "Connecting ChatGPT to Yandex Station and Alice speakers",
      setup_chatgpt_faq_desc: "To connect ChatGPT to your Yandex Station, add the MCP URL (<code class=\"mcp-url-slot\">" + mcpUrl + "</code>) in ChatGPT, sign in with your Yandex ID, and choose your permissions. For device control and scenarios, standard access is sufficient. If you want ChatGPT to play voice responses on your Yandex Station, connect Quasar in the account area to enable speech synthesis (TTS) and text commands.",
      setup_other_title: "Configurations for other MCP clients",
      setup_other_desc: "Other clients that connect to remote MCP servers with OAuth 2.1 authorization (Claude Code, Cursor, Windsurf, Zed) should work, but we have not tested them. Copy the configuration format below:",
      setup_walk_title: "What happens",
      setup_walk_list: "<li>You add the MCP URL and the assistant opens a sign-in window.</li><li>You sign in with Yandex ID and allow mctl-alice to access your Smart Home.</li><li>The consent page shows which assistant is asking, and you can untick permissions you do not want: <code>iot:view</code> (see devices), <code>iot:control</code> (control them), <code>quasar</code> (speech and text commands on speakers).</li><li>You go back to the assistant and write, for example: “Which speakers do I have?” or “Turn off all the lights in the kitchen”.</li><li>Optionally, connect Quasar on the <a href=\"/account\">account page</a> so speakers can say phrases and run text commands. Everything else works without it.</li>",
      setup_data_title: "Your data and how to revoke access",
      setup_data_list: "<li><strong>Device history.</strong> The hosted service does not collect or store device state history, so there is nothing to turn on. The <code>alice_get_device_history</code> tool returns no new data here.</li><li><strong>Your data.</strong> What is stored and for how long is listed in the <a href=\"/privacy\">privacy policy</a>. There is no export button. To get a copy of what we hold about your account, email <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.</li><li><strong>Disconnect an assistant.</strong> On the <a href=\"/account\">account page</a>, click “Revoke” next to the assistant: its tokens stop working immediately.</li><li><strong>Disconnect Quasar.</strong> The button on the account page deletes the stored web session and the <code>mctl-*</code> scenarios the service created.</li><li><strong>Delete everything.</strong> “Delete all my data” on the account page erases your account, tokens, sessions and <code>mctl-*</code> scenarios.</li><li><strong>On the Yandex side.</strong> Deleting data in mctl-alice erases our copies of your keys but does not revoke them at Yandex. You can revoke the app's access and the web session created by the QR sign-in in <a href=\"https://id.yandex.ru/security\" target=\"_blank\" rel=\"noopener\">Yandex ID</a>.</li>",
      setup_btn_account: "Account",
      notfound_page_title: "mctl-alice — Page not found",
      notfound_title: "Page not found",
      notfound_desc: "There is no such page. The link may be outdated or the address may contain a typo."
    }
  };

  // The server already put the English text in; pages that build messages in
  // the browser read theirs from here.
  window.mctlAliceTranslations = translations;

  // Mark the current section in the service row (the same markup serves every page).
  var here = (window.location && window.location.pathname || "").replace(/(.)\/$/, "$1");
  Array.prototype.forEach.call(document.querySelectorAll(".mx-sub-links a"), function (link) {
    if (link.pathname !== here) return;
    link.setAttribute("aria-current", "page");
    // On a phone the links scroll sideways: bring this one clear of the fade.
    var strip = link.parentNode;
    var past = link.offsetLeft + link.offsetWidth - (strip.offsetLeft + strip.clientWidth - 24);
    if (past > 0) strip.scrollLeft = past;
  });

  updateUrls();


  // ── Confirm before destructive forms ────────────────────────────────────
  // Forms carry data-confirm instead of inline onsubmit handlers, which the
  // Content-Security-Policy does not allow.
  document.addEventListener("submit", function (event) {
    var form = event.target;
    var message = form && form.getAttribute ? form.getAttribute("data-confirm") : null;
    if (message && !window.confirm(message)) event.preventDefault();
  });
})();
