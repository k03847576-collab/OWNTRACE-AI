import fs from 'node:fs';
import path from 'node:path';
import { normalizeJsonState } from './repository.js';

/**
 * Synchronous by design: it preserves the current Express application's
 * request semantics while placing all JSON file access behind this boundary.
 * PostgreSQL is deliberately asynchronous and is not selected by default.
 */
export class JsonRepository {
  #fs;
  #dataFile;
  #seedFactory;
  #state;

  constructor({ dataFile, seed, fsModule = fs }) {
    if (!dataFile) throw new Error('A JSON data file path is required.');
    if (typeof seed !== 'function' && (!seed || typeof seed !== 'object')) {
      throw new Error('A JSON seed object or seed factory is required.');
    }
    this.#fs = fsModule;
    this.#dataFile = path.resolve(dataFile);
    this.#seedFactory = typeof seed === 'function' ? seed : () => structuredClone(seed);
    this.#state = null;
  }

  get dataFile() {
    return this.#dataFile;
  }

  get state() {
    if (!this.#state) throw new Error('Repository has not been loaded.');
    return this.#state;
  }

  load() {
    if (!this.#fs.existsSync(this.#dataFile)) {
      this.#fs.mkdirSync(path.dirname(this.#dataFile), { recursive: true });
      this.#state = normalizeJsonState(this.#seedFactory());
      this.save();
      return this.#state;
    }

    try {
      this.#state = normalizeJsonState(JSON.parse(this.#fs.readFileSync(this.#dataFile, 'utf8')));
      return this.#state;
    } catch (error) {
      throw new Error(`Could not read configured JSON data store: ${error.message}`);
    }
  }

  save() {
    if (!this.#state) throw new Error('Repository has not been loaded.');
    const temporary = `${this.#dataFile}.${process.pid}.${Date.now()}.tmp`;
    try {
      this.#fs.mkdirSync(path.dirname(this.#dataFile), { recursive: true });
      this.#fs.writeFileSync(temporary, JSON.stringify(this.#state, null, 2), { mode: 0o600 });
      this.#fs.renameSync(temporary, this.#dataFile);
    } catch (error) {
      try {
        if (this.#fs.existsSync(temporary)) this.#fs.unlinkSync(temporary);
      } catch {
        // The original data file remains authoritative; do not mask the write error.
      }
      throw new Error(`Could not persist configured JSON data store: ${error.message}`);
    }
  }

  transaction(mutator) {
    const before = structuredClone(this.state);
    try {
      const result = mutator(this.state);
      this.save();
      return result;
    } catch (error) {
      this.#state = before;
      throw error;
    }
  }

  health() {
    return { ok: Boolean(this.#state), mode: 'json', dataFile: this.#dataFile };
  }
}

export function createJsonRepository(options) {
  return new JsonRepository(options);
}
