/*
 * Zeish desktop viewer
 * This file is licensed under the 2-Clause BSD license (see LICENSE.txt).
 */

import RFB from '../core/rfb.js';

const RETRY_DELAYS_MS = [250, 500, 1000, 2000, 4000, 8000];
const CONNECT_TIMEOUT_MS = 15000;
const SESSION_CHECK_TIMEOUT_MS = 5000;
const INPUT_REPORT_INTERVAL_MS = 5000;

const params = new URLSearchParams(location.search);
const viewOnly = ['1', 'true'].includes(params.get('view_only'));
const embedded = window.parent !== window;

const screen = document.getElementById('screen');
const lastFrame = document.getElementById('last_frame');
const noticeText = document.getElementById('notice_text');

let rfb = null;
let canvas = null;
let failures = 0;
let retryTimer = null;
let connectTimer = null;
let stopped = false;

// Nothing here is secret, and the embedding origin is not known in advance.
function report(message) {
    if (embedded) {
        window.parent.postMessage({ source: 'zeish-desktop', ...message }, '*');
    }
}

function setState(state, text) {
    document.body.dataset.state = state;
    if (text) {
        noticeText.textContent = text;
    }
    report({ type: 'state', state });
}

function connect() {
    clearTimeout(retryTimer);
    retryTimer = null;

    const { url } = window.desktop;
    const { socket, received } = takeEarlyConnection();

    // 'shared' keeps other viewers connected. Some VNC servers drop everyone
    // else when a client joins without it.
    rfb = new RFB(screen, socket ?? url, { shared: true });
    rfb.scaleViewport = true;
    rfb.viewOnly = viewOnly;
    rfb.background = 'transparent';
    rfb.addEventListener('connect', handleConnect);
    rfb.addEventListener('disconnect', handleDisconnect);
    rfb.addEventListener('credentialsrequired', () => {
        stop('failed', 'This desktop needs a password, which this viewer does not support');
    });

    connectTimer = setTimeout(() => rfb?.disconnect(), CONNECT_TIMEOUT_MS);

    for (const message of received) {
        socket.onmessage(message);
    }
}

// The connection that the page opened before this script ran, once, unless it
// has ended already.
function takeEarlyConnection() {
    const { socket, received } = window.desktop;
    window.desktop.socket = null;
    const usable = socket?.readyState === WebSocket.CONNECTING ||
        socket?.readyState === WebSocket.OPEN;
    return usable ? { socket, received } : { socket: null, received: [] };
}

function handleConnect() {
    clearTimeout(connectTimer);
    failures = 0;
    canvas = screen.querySelector('canvas');
    setState('connected');
    if (document.hasFocus()) {
        rfb.focus();
    }
}

async function handleDisconnect() {
    clearTimeout(connectTimer);
    const wasConnected = document.body.dataset.state === 'connected';
    rfb = null;
    if (stopped) {
        return;
    }

    // noVNC detaches its canvas but the pixels survive, so show the last
    // frame dimmed rather than going black for a drop that heals in a second.
    if (wasConnected && canvas) {
        lastFrame.replaceChildren(canvas);
    }
    const reconnecting = canvas !== null;
    const slow = failures >= RETRY_DELAYS_MS.length;
    setState(reconnecting ? 'reconnecting' : 'connecting',
             slow ? 'The desktop is not responding. Still trying' :
                 reconnecting ? 'Reconnecting' : 'Starting desktop');

    if (!wasConnected && await sessionExpired()) {
        handleExpired();
        return;
    }
    const delay = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)];
    failures += 1;
    retryTimer = setTimeout(connect, delay);
}

// A refused WebSocket looks the same whether the desktop is still booting or
// the session ended, so ask for this page again: only an ended session is
// answered with a login redirect or a 401. No retry is scheduled until this
// settles, so a stalled answer has to count as "not expired".
async function sessionExpired() {
    try {
        const response = await fetch(location.href, {
            cache: 'no-store',
            headers: { Accept: 'text/html' },
            redirect: 'manual',
            signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS),
        });
        return response.type === 'opaqueredirect' || response.status === 401;
    } catch {
        return false;
    }
}

function handleExpired() {
    if (embedded) {
        // The login page refuses to be framed. The embedder has to load a
        // fresh URL.
        stop('expired', 'Session expired. Reload to continue');
    } else {
        stopped = true;
        location.reload();
    }
}

function stop(state, text) {
    stopped = true;
    clearTimeout(retryTimer);
    setState(state, text);
    rfb?.disconnect();
}

function retryNow() {
    if (retryTimer !== null) {
        failures = 0;
        connect();
    }
}

let lastInputReport = 0;
function reportInput() {
    const now = Date.now();
    if (rfb && now - lastInputReport >= INPUT_REPORT_INTERVAL_MS) {
        lastInputReport = now;
        report({ type: 'input' });
    }
}

for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
    window.addEventListener(type, reportInput, { capture: true, passive: true });
}
window.addEventListener('focus', () => rfb?.focus());
window.addEventListener('online', retryNow);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        retryNow();
    }
});
// Close the socket now rather than leaving the server to time it out.
window.addEventListener('pagehide', () => {
    stopped = true;
    clearTimeout(retryTimer);
    rfb?.disconnect();
});
window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
        location.reload();
    }
});

setState('connecting');
connect();
