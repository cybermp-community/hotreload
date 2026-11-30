/**
 * Entry of the published package types.
 *
 * The shapes themselves live in the `shared` realm, so the addon and its
 * consumers use one declaration; `types:build` emits them into `generated/`.
 */
export * from './generated/index.js';
