// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* One page with a checkbox for each of the HMI's speed locks. The
 * video-in-motion tool keeps and applies the choice; the app only shows and
 * changes it, and need not run for it. */
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const someipBuilders = require('oap-sdk/src/someip/someipBuilders');
const i18n = require('./i18n.js');
const { Control } = require('./control.js');

const logger = logging.getSDKLogger();
const { t } = i18n;

const STATE_NAME = 'ST_OnlineApps_VideoInMotion';
const STATUS_NAME = 'vimStatus';
const PREVIEW_NAME = 'vimPreview';
const RESTART_NAME = 'vimRestart';
/* each checkbox: the tool's key, its text, and the picture and text beside it while it has the focus */
const BOXES = {
    vimVideo: { key: 'video', text: () => t('Video in motion'), image: 'preview-video.png',
        about: () => t('Lets passengers watch videos in motion') },
    vimOthers: { key: 'others', text: () => t('Other functions in motion'), image: 'preview-others.png',
        about: () => t('Lets passengers type and read full messages in motion') }
};
const RESTART_ABOUT = { image: 'preview-restart.png', about: () => t('Restart the head unit to finish setup') };
const PRESS_DEDUPE_MS = 400;
const LANG_INIT_WAIT_MS = 150;
const HMI_CONTEXT = ['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'];
/* BMW's power manager, and its normal restart as an application asks for it. */
const LIFECYCLE = ['org.genivi.nodestatemanager.LifecycleControl', 'NSMLifecycleControl'];
const RESTART = { RestartReason: 'NsmRestartReason_Application', RestartType: 1 };
/* The display stops redrawing once the restart is announced: time to show "Restarting" first. */
const RESTART_SHOW_MS = 500;
const RESTART_WAIT_MS = 60000;
const FOREGROUND_REASONS = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];

class VideoInMotionApp extends OnlineApp {
    constructor() {
        super();
        this._state = null;
        this._ready = false;
        this._components = {};
        this._written = {};
        this._lastPress = {};
        this._focus = 'vimVideo';
        this._restarting = false;
        this._visible = false;
        this._sawForeground = false;
        this._shutdownPromise = null;
        this._control = new Control(logger);
        this._control.on('change', () => this._render());
        this.on('initialized', () => this._appInitialized()
            .catch((err) => logger.error(`init failed: ${err && err.message}`)));
        this.on('shutdown', () => this._handleShutdown());
        this.on('error', (err) => logger.warn(`OnlineApp error: ${err && err.message}`));
        this.on('entryPointExecute', (uuid) => this._onEntryPointExecute(uuid));
        this.on('changeVisibility', (data) => {
            if (data && data.visible === false) {
                this._setVisible(false);
            }
        });
    }

    _appInitialized() {
        if (!this.rhmiApplication) {
            return this.initialized();
        }
        const data = this.getVisibilityData && this.getVisibilityData();
        const foreground = FOREGROUND_REASONS.includes((data && data.reason) || this.startReason);
        return this._setupRhmi(this._setupLanguage())
            .then(() => this._registerEntryPoint())
            .then(() => {
                // ACTIVE before initialized() reports the first app status, so the manager keeps the app running
                if (foreground) {
                    this.registerActive();
                }
                return this.initialized();
            })
            .then(() => {
                if (foreground) {
                    this._sawForeground = true;
                    this._setVisible(true);
                }
                const uuid = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
                return uuid ? this._onEntryPointExecute(uuid) : undefined;
            });
    }

    _setupRhmi(langReady) {
        const rhmi = this.rhmiApplication;
        this._state = rhmi.getByName(STATE_NAME);
        Object.keys(BOXES).concat(STATUS_NAME, PREVIEW_NAME, RESTART_NAME).forEach((name) => {
            this._components[name] = rhmi.getByName(name);
        });
        const byId = {};
        Object.keys(BOXES).forEach((name) => {
            const comp = this._components[name];
            byId[Number(comp.getId())] = name;
            comp.on('action', () => this._press(name));
            comp.on('focus', (ev) => {
                if (ev && [true, 1, 'true', '1'].includes(ev.value)) {
                    this._focus = name;
                    this._render();
                }
            });
        });
        this._components[RESTART_NAME].on('action', () => this._restart());
        // Presses also arrive as the application's raw 'userEvent'; _press keeps one of the two.
        rhmi.on('userEvent', (ev) => {
            const name = ev && ev.eventType === 'ACTION' && byId[Number(ev.sourceId)];
            if (name) {
                this._press(name);
            }
        });
        rhmi.on('applicationStackChanged', (stack) => {
            // the empty stack seen during startup says nothing
            if (!stack || typeof stack !== 'object' || !Object.keys(stack).length) {
                return;
            }
            if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                this._sawForeground = true;
                this._setVisible(true);
            } else if (this._sawForeground) {
                this._setVisible(false);
            }
        });
        rhmi.on('restoreHmi', () => {
            this._written = {};
            this._render();
        });
        const waitLang = Promise.race([langReady, new Promise((resolve) => setTimeout(resolve, LANG_INIT_WAIT_MS))]);
        return Promise.all([this._state.updateResources(), waitLang]).then(() => {
            this._ready = true;
            this._render();
        });
    }

    /* The words follow the HMI's display language; English without it. */
    _setupLanguage() {
        const set = (v) => {
            if (i18n.setHmiLanguage(v)) {
                this._render();
            }
        };
        let proxy;
        return Promise.resolve()
            .then(() => someipBuilders.buildTypedProxy(HMI_CONTEXT[0], HMI_CONTEXT[1]))
            .then((p) => { proxy = p; return proxy.init(); })
            .then(() => proxy.waitUntilAvailable())
            .then(() => proxy.currentDisplayLanguage.subscribe(set))
            .then(() => proxy.currentDisplayLanguage.getValue())
            .then(set)
            .catch((err) => logger.warn(`display language unavailable: ${err && err.message}`));
    }

    /* The app manager makes the tile from application.json and hands it over at start. */
    _registerEntryPoint() {
        const uuids = this.appDescription.application.entryPoints.map((d) => d.uuid);
        const ours = this.getEntryPoints().find((ep) => uuids.includes(ep.getDescription().uuid));
        if (!ours) {
            return Promise.reject(new Error('no entry point handed over by the manager'));
        }
        return ours.init()
            .then(() => this.rhmiApplication.mapEntryState(ours.getDescription().uuid, this._state))
            .then(() => ours.setAvailability('ENABLED'));
    }

    _onEntryPointExecute(uuid) {
        if (this._shutdownPromise || !this.rhmiApplication || !uuid) {
            return Promise.resolve();
        }
        this._sawForeground = true;
        this._setVisible(true);
        return Promise.resolve(this.rhmiApplication.openEntryState(uuid))
            .catch((err) => logger.warn(`openEntryState failed: ${err && err.message}`));
    }

    _setVisible(visible) {
        if (this._shutdownPromise || this._visible === visible) {
            return;
        }
        this._visible = visible;
        if (this._initialized && this._appStatusService) {
            (visible ? [this.registerActive(), this.registerHmiVisible()] : [this.unregisterHmiVisible(), this.registerInactive()])
                .forEach((report) => Promise.resolve(report).catch((err) =>
                    logger.warn(`app status report failed: ${err && err.message}`)));
        }
        if (visible) {
            this._control.open();
        } else {
            this._control.close();
        }
    }

    _press(name) {
        const now = Date.now();
        if (now - (this._lastPress[name] || 0) >= PRESS_DEDUPE_MS) {
            this._lastPress[name] = now;
            this._control.toggle(BOXES[name].key);
        }
        // The SDK ticks or unticks the box at every press; the tool's status decides what it shows.
        delete this._written[`${name}:eParam_RowSelected`];
        this._render();
    }

    /* The tool's service first runs at the head unit's next start. */
    _restart() {
        if (this._restarting) {
            return;
        }
        this._restarting = true;
        this._render();
        const stayed = () => {
            this._restarting = false;
            this._render();
        };
        let proxy;
        new Promise((resolve) => setTimeout(resolve, RESTART_SHOW_MS))
            .then(() => someipBuilders.buildTypedProxy(LIFECYCLE[0], LIFECYCLE[1]))
            .then((p) => { proxy = p; return proxy.init(); })
            .then(() => proxy.waitUntilAvailable())
            .then(() => proxy.RequestNodeRestart(RESTART))
            .then((answer) => {
                logger.info(`restart asked for: ${JSON.stringify(answer)}`);
                setTimeout(stayed, RESTART_WAIT_MS);
            })
            .catch((err) => {
                logger.warn(`restart failed: ${err && err.message}`);
                stayed();
            });
    }

    _write(name, key, value, write) {
        const id = `${name}:${key}`;
        if (this._written[id] === value) {
            return;
        }
        this._written[id] = value;
        Promise.resolve().then(write).catch((err) => {
            delete this._written[id];
            logger.warn(`${id}: ${err && err.message}`);
        });
    }

    _cell(name, cell, value, type) {
        this._write(name, cell, value, () => this._components[name].setValue(0, cell, value, type));
    }

    _show(name, visible) {
        this._write(name, 'Visible', visible, () => this._components[name].setVisible(visible));
    }

    _render() {
        if (!this._ready || this._shutdownPromise) {
            return;
        }
        const s = this._control.status;
        const usable = !!s && s.state !== 'unsupported';
        const pending = !s && this._control.absent;
        Object.keys(BOXES).forEach((name) => {
            const { key, text } = BOXES[name];
            this._cell(name, 'Text', text(), 'Text');
            if (s) {
                this._cell(name, 'eParam_RowSelected', s[key] === 1, 'Bool');
            }
            this._write(name, 'Enabled', usable, () => this._components[name].setEnabled(usable));
            this._show(name, !pending);
        });
        const { image, about } = pending ? RESTART_ABOUT : BOXES[this._focus];
        this._cell(PREVIEW_NAME, 'Illustration', image, 'ResourceId');
        this._cell(PREVIEW_NAME, 'Description', about(), 'Text');
        let problem = '';
        if (s && s.state === 'unsupported') {
            problem = t('Not supported on this head unit');
        } else if (s && s.state === 'starting') {
            problem = t('Starting…');
        } else if (pending) {
            problem = this._restarting ? t('Restarting') : t('Restart pending');
        }
        this._cell(STATUS_NAME, 'Text', problem, 'Text');
        this._show(STATUS_NAME, !!problem);
        this._cell(RESTART_NAME, 'Text', t('Restart now'), 'Text');
        this._show(RESTART_NAME, pending && !this._restarting);
    }

    _handleShutdown() {
        if (!this._shutdownPromise) {
            this._control.close();
            this._shutdownPromise = this.destroyBundles()
                .catch((err) => logger.info(`destroyBundles: ${err && err.message}`))
                .then(() => process.exit(0));
        }
        return this._shutdownPromise;
    }
}

const app = new VideoInMotionApp();
app.start().catch((err) => {
    /* Stays resident so the manager can stop or restart it. */
    logger.error(`robertn_video_in_motion failed to start: ${err && err.message}`);
});
