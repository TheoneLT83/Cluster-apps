// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * The app's client of the video-in-motion tool's socket (its README.md,
 * "Socket"). Open while the page shows. `status` is the tool's last one,
 * null without a connection; `absent` says there is no tool to connect to.
 * Emits 'change'.
 */
const EventEmitter = require('events');
const net = require('net');

const SOCKET = '/dev/shm/video-in-motion/control.sock';
const RETRY_MS = 1000;

class Control extends EventEmitter {
    constructor(log) {
        super();
        this._log = log;
        this._open = false;
        this._socket = null;
        this._retry = null;
        this.status = null;
        this.absent = false;
    }

    open() {
        if (!this._open) {
            this._open = true;
            this._connect();
        }
    }

    close() {
        this._open = false;
        clearTimeout(this._retry);
        if (this._socket) {
            this._socket.destroy();
            this._socket = null;
        }
        this.status = null;
    }

    /* Asks for the lock's other state; the tool's answer says what holds. */
    toggle(key) {
        if (this._socket && this.status) {
            this._socket.write(JSON.stringify({ cmd: 'set', [key]: this.status[key] ? 0 : 1 }) + '\n');
        }
    }

    _connect() {
        const socket = net.connect(SOCKET);
        let buf = '';
        this._socket = socket;
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            buf += chunk;
            const lines = buf.split('\n');
            buf = lines.pop();
            lines.forEach((line) => this._line(socket, line));
        });
        socket.on('error', (err) => {
            if (!this.absent) {
                this._log.warn(`${SOCKET}: ${err && err.code}`);
            }
        });
        socket.on('close', () => {
            if (this._socket !== socket) {
                return;
            }
            this._socket = null;
            this.absent = !this.status;
            this.status = null;
            this._retry = setTimeout(() => this._connect(), RETRY_MS);
            this.emit('change');
        });
    }

    _line(socket, line) {
        let msg = null;
        try {
            msg = JSON.parse(line);
        } catch (e) {
            this._log.warn(`bad line from the tool: ${line.slice(0, 80)}`);
        }
        if (msg && msg.ev === 'status' && this._socket === socket) {
            this.status = msg;
            this.absent = false;
            this.emit('change');
        }
    }
}

module.exports = { Control, SOCKET };
