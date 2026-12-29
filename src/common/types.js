'use strict';
// @ts-check
/** @typedef {import('nmux/base/types').Clock} Clock */
/** @typedef {{liveStatus: boolean, assignableSessionId: boolean, nameInArgv: boolean,
 *             remoteControl: 'per-session'|'daemon'|false, trustGate: boolean, emptyLastRow: boolean}} Capabilities */
/** @typedef {{id: string, label: string, capabilities: Capabilities, draftKey: string,
 *             mode: {key: string, shown: RegExp, plain: RegExp}|null, commands: {name: string, say: string, screen?: boolean}[],
 *             recover: {modes: string, nudge: boolean},
 *             input: {sign: string, ruled: boolean, coloured: boolean, suggests: boolean, hint?: RegExp},
 *             resolveBin: Function, buildLaunch: Function, writeSettingsFile: Function,
 *             observe: Function, preflight: Function, doctorChecks: Function,
 *             discoverSessionId: Function, extraArgsAllow: Function, findResumeSession: Function,
 *             matchSetup?: (screen: string) => 'login'|'trust'|null}} Agent */
module.exports = {};
