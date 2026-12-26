// ==UserScript==
// @name         Steam Inventory Toolbox
// @namespace    steam-inventory-toolbox
// @version      1.4.0
// @description  Selección múltiple en el inventario (vender, gemas, abrir sobres), fabricar insignias en bloque o regalar sus cromos a un amigo, y valor total del inventario. Sin servidores externos: solo habla con steamcommunity.com.
// @author       Aique (KikeKnox en GitHub)
// @license      MIT
// @copyright    2026 Aique (KikeKnox on GitHub)
// @match        https://steamcommunity.com/id/*
// @match        https://steamcommunity.com/profiles/*
// @match        https://steamcommunity.com/market*
// @grant        none
// @downloadURL  none
// @noframes
// @run-at       document-idle
// ==/UserScript==

/*
 * MIT License
 *
 * Copyright (c) 2026 Aique (KikeKnox on GitHub)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/*
 * Notas de mantenimiento
 * - Steam carga Prototype.js, que pisa Array.from y Array.prototype.entries: no usarlos aquí.
 * - Los endpoints y la fórmula de comisiones están copiados del comportamiento de los propios
 *   scripts de Steam (badges.js, economy_v2.js y el diálogo de venta), revisados en diciembre de 2026.
 * - Seguridad: los nombres (amigos, objetos, juegos) los eligen terceros. Van siempre por textContent y
 *   pasan por clean(). Nada identifica a una persona salvo su SteamID.
 * - Sobre el inventario de Steam (nativeView) se usan sus propios objetos: g_ActiveInventory, Filter y UserYou.
 * - @downloadURL none: el script no se actualiza solo desde ningún sitio.
 */
(() => {
    'use strict';

    // #region puro (sin DOM ni red)

    const CURRENCIES = {
        1: 'USD', 2: 'GBP', 3: 'EUR', 4: 'CHF', 5: 'RUB', 6: 'PLN', 7: 'BRL', 8: 'JPY', 9: 'NOK', 10: 'IDR',
        11: 'MYR', 12: 'PHP', 13: 'SGD', 14: 'THB', 15: 'VND', 16: 'KRW', 17: 'TRY', 18: 'UAH', 19: 'MXN', 20: 'CAD',
        21: 'AUD', 22: 'NZD', 23: 'CNY', 24: 'INR', 25: 'CLP', 26: 'PEN', 27: 'COP', 28: 'ZAR', 29: 'HKD', 30: 'TWD',
        31: 'SAR', 32: 'AED', 33: 'SEK', 34: 'ARS', 35: 'ILS', 36: 'BYN', 37: 'KZT', 38: 'KWD', 39: 'QAR', 40: 'CRC',
        41: 'UYU', 42: 'BGN', 43: 'HRK', 44: 'CZK', 45: 'DKK', 46: 'HUF', 47: 'RON',
    };

    // Insignias de eventos: se pueden subir sin límite de nivel.
    const EVENT_BADGES = new Set([
        245070, 762800, 876740, 991980, 1195670, 1343890, 1465680, 1658760, 1797760, 2021850, 2243720,
        2459330, 2640280, 2861690, 2861720, 3558920, 3558940, 4761370,
    ]);

    function formatMoney(cents, currency) {
        const code = CURRENCIES[currency];
        const value = cents / 100;
        return code
            ? new Intl.NumberFormat('es-ES', { style: 'currency', currency: code }).format(value)
            : value.toFixed(2);
    }

    // "1.234,56€", "$1,234.56", "0,--€", "¥ 1,234", "12 345 руб." -> céntimos (0 si no hay número)
    function parseMoney(text) {
        const s = String(text || '').replace(/--/g, '00').replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
        if (!s) return 0;
        const m = s.match(/^(.*)[.,](\d{1,2})$/);
        const whole = (m ? m[1] : s).replace(/[.,]/g, '') || '0';
        const dec = m ? m[2].padEnd(2, '0') : '00';
        return parseInt(whole, 10) * 100 + parseInt(dec, 10);
    }

    // Precio escrito a mano: solo formas inequívocas ("1", "1,5", "1.50"). NaN si no se entiende.
    // parseMoney no vale aquí: leería "0,100" como 100 y "-5" como 5.
    function parsePriceInput(text) {
        const m = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(String(text).replace(/[\s€]/g, ''));
        return m ? parseInt(m[1], 10) * 100 + parseInt((m[2] || '').padEnd(2, '0'), 10) : NaN;
    }

    // Quita caracteres invisibles y de dirección de texto, que sirven para falsear nombres.
    function clean(text) {
        return String(text ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
    }

    // Reduce un nombre a su "aspecto" para detectar imitaciones: MiCuenta = Mi Cuenta = MіCuеntа (cirílico) = M1Cuenta.
    const LOOKALIKES = {
        а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', ј: 'j', ԁ: 'd', һ: 'h',
        і: 'l', ӏ: 'l', α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'l', κ: 'k', μ: 'u', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ı: 'l',
        i: 'l', 1: 'l', '|': 'l', 0: 'o', 3: 'e', 4: 'a', 5: 's', 7: 't', $: 's', '@': 'a',
    };
    function lookalikeKey(name) {
        const base = clean(name).normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
        const key = [...base].map((c) => LOOKALIKES[c] || c).join('').replace(/[^\p{L}\p{N}]/gu, '').replace(/rn/g, 'm').replace(/vv/g, 'w');
        return key || base;
    }

    // Aviso para un precio de venta. `usual` es el precio habitual (mediana de ventas) y `bid` la mejor orden de compra.
    // serious = perderías mucho: requiere confirmación aparte.
    function priceWarning(cents, { usual, bid }, floor) {
        const worth = Math.max(usual || 0, bid || 0);
        if (cents * 2 < worth && worth - cents >= 5 * floor) return { text: 'Muy por debajo de lo habitual', serious: true };
        if (bid && cents < bid) return { text: 'Por debajo de la mejor compra', serious: false };
        if (usual && cents > usual * 3 && cents - usual >= 5 * floor) return { text: 'Muy por encima de lo habitual', serious: false };
        return null;
    }

    // Comisiones: misma aritmética que el diálogo de venta de Steam.
    // fees = { steam, publisher } (tantos por uno); wallet = { floor, increment }
    function roundToIncrement(value, wallet, up) {
        if (value <= wallet.floor) return wallet.floor;
        let r = value;
        if (wallet.increment > 1) {
            const q = value / wallet.increment;
            r = (up ? Math.ceil(q) : Math.floor(q + 0.5)) * wallet.increment;
        }
        return Math.max(r, wallet.floor);
    }

    function feeOn(base, rate, wallet) {
        return rate <= 1e-5 ? 0 : roundToIncrement(Math.trunc(base * rate), wallet, false);
    }

    // Lo que paga el comprador si el vendedor quiere recibir `seller`.
    function buyerPays(seller, fees, wallet) {
        if (!seller) return 0;
        const base = roundToIncrement(seller, wallet, true);
        return base + feeOn(base, fees.steam, wallet) + feeOn(base, fees.publisher, wallet);
    }

    // Lo que recibe el vendedor si el comprador paga `buyer`.
    function sellerGets(buyer, fees, wallet) {
        const { floor, increment } = wallet;
        const norm = (v) => (v === 0 ? 0 : roundToIncrement(v, wallet, true));
        let base = norm(Math.min(Math.trunc(buyer / (1 + fees.steam + fees.publisher)), buyer - 2 * floor));
        for (let i = 0; i < 3; i++) {
            const total = buyerPays(base, fees, wallet);
            if (total === buyer) break;
            if (total > buyer) {
                base = norm(base - increment);
                break;
            }
            base = norm(base + increment);
        }
        return Math.max(base, floor);
    }

    // Extrae el objeto JSON asignado a una variable global dentro del HTML de una página.
    function extractJson(html, name) {
        const m = new RegExp(`${name}\\s*=\\s*(?=\\{)`).exec(html);
        if (!m) return null;
        const start = m.index + m[0].length;
        let depth = 0;
        let inString = false;
        for (let i = start; i < html.length; i++) {
            const c = html[i];
            if (inString) {
                if (c === '\\') i++;
                else if (c === '"') inString = false;
            } else if (c === '"') inString = true;
            else if (c === '{') depth++;
            else if (c === '}' && --depth === 0) {
                try {
                    return JSON.parse(html.slice(start, i + 1));
                } catch {
                    return null;
                }
            }
        }
        return null;
    }

    // Etiquetas de un objeto para los filtros, con las que añade la propia página de Steam (categoría «Misc.»).
    function filterTags(d) {
        const tags = (Array.isArray(d.tags) ? d.tags : []).filter((t) => t && typeof t.category === 'string').map((t) => ({
            category: t.category,
            group: clean(t.localized_category_name) || t.category,
            id: String(t.internal_name),
            name: clean(t.localized_tag_name || t.name) || String(t.internal_name),
            color: /^[0-9a-f]{6}$/i.test(t.color) ? `#${t.color}` : '',
        }));
        const misc = (id, name) => tags.push({ category: 'misc', group: 'Misc.', id, name, color: '' });
        if (d.sealed && Number(d.sealed_type) === 1) misc('onmarket', 'Anunciado en el mercado de la comunidad');
        else {
            if (d.sealed) misc('sealed', 'Protegido contra intercambios');
            if (d.tradable) misc('tradable', 'Intercambiable');
            else misc('untradable', 'No intercambiable');
            if (d.marketable) misc('marketable', 'Comerciable');
            else misc('unmarketable', 'No comerciable');
        }
        // Esta no es de Steam: la añade el script.
        if (gemInfo(d)) misc('sit_gems', 'Convertible en gemas');
        return tags;
    }

    // Texto en el que busca el filtro de Steam: nombre, tipo y descripciones.
    const filterText = (d) => [d.name, d.type, ...[d.descriptions, d.owner_descriptions].flatMap((l) => (Array.isArray(l) ? l.map((x) => x && x.value) : []))]
        .filter(Boolean).join('\n').toLowerCase();

    // Como en Steam: todas las palabras, en cualquier orden, y al menos una etiqueta de cada categoría marcada.
    // chosen: Map categoría → Set de etiquetas.
    function matchesFilter(item, text, chosen) {
        return text.toLowerCase().split(' ').every((word) => item.text.includes(word))
            && [...chosen].every(([category, ids]) => !ids.size || item.tags.some((t) => t.category === category && ids.has(t.id)));
    }

    function tagOf(d, category) {
        const t = (d.tags || []).find((x) => x.category === category);
        return t ? t.internal_name : '';
    }

    function itemType(appid, d) {
        if (Number(appid) !== 753) return 'other';
        switch (tagOf(d, 'item_class')) {
            case 'item_class_2': return tagOf(d, 'cardborder') === 'cardborder_1' ? 'foil' : 'card';
            case 'item_class_3': return 'background';
            case 'item_class_4': return 'emoticon';
            case 'item_class_5': return 'booster';
            case 'item_class_7': return 'gems';
            default: return 'other';
        }
    }

    // Enlace "convertir en gemas" del objeto -> { appid, type, border } o null.
    function gemInfo(d) {
        for (const a of d.owner_actions || []) {
            const m = /GetGooValue\(\s*'?[^,']+'?\s*,\s*'?[^,']+'?\s*,\s*'?(\d+)'?\s*,\s*'?(\d+)'?\s*,\s*'?(\d+)'?/.exec(a.link || '');
            if (m) return { appid: m[1], type: m[2], border: m[3] };
        }
        return null;
    }

    function hashOf(d) {
        return d.market_hash_name || d.market_name || d.name || '';
    }

    // Última venta conocida en la respuesta de /market/pricehistory -> { price (céntimos), time (s), usual } o null.
    // `usual` es la mediana, ponderada por ventas, de los 30 días anteriores a esa última venta (o de los
    // últimos puntos si hubo pocas): una compra suelta a un precio absurdo no la mueve.
    // Con raw=1 cada punto es { time, price_median, purchases }; sin él, [fecha, precio, "ventas"].
    function lastSale(points) {
        const sales = [];
        for (const p of Array.isArray(points) ? points : []) {
            if (!p) continue;
            const old = Array.isArray(p);
            const price = Math.round(parseFloat(old ? p[1] : p.price_median) * 100);
            const count = parseInt(old ? p[2] : p.purchases, 10);
            // "Jul 02 2014 01: +0" no es una fecha válida para Date: se usan solo mes, día y año.
            const time = (old ? Date.parse(String(p[0]).split(' ').slice(0, 3).join(' ')) / 1000 : Number(p.time)) || 0;
            if (price > 0 && count > 0) sales.push({ price, count, time });
        }
        if (!sales.length) return null;
        const last = sales.pop();
        let recent = sales.filter((x) => x.time >= last.time - 30 * 86400);
        if (recent.length < 5) recent = sales.slice(-10);
        recent.sort((a, b) => a.price - b.price);
        let half = recent.reduce((n, x) => n + x.count, 0) / 2;
        let usual = 0;
        for (const x of recent) {
            usual = x.price;
            half -= x.count;
            if (half <= 0) break;
        }
        return { price: last.price, time: last.time, usual };
    }

    // Elige cromos para regalar: `sets` copias de cada uno de los cromos distintos.
    // Devuelve { max, pick(n) }; max es 0 si falta algún cromo del juego completo.
    function completeSets(items, distinct) {
        const byCard = new Map();
        for (const it of items) {
            if (!byCard.has(it.hash)) byCard.set(it.hash, []);
            byCard.get(it.hash).push(it);
        }
        const groups = [...byCard.values()];
        const max = distinct > 0 && groups.length === distinct ? Math.min(...groups.map((g) => g.length)) : 0;
        return { max, pick: (n) => groups.flatMap((g) => g.slice(0, Math.min(n, max))) };
    }

    // Cuántos niveles se pueden fabricar ya.
    function craftableLevels({ appid, border, level, sets }) {
        const cap = border ? 1 : 5;
        // Si Steam ofrece fabricar por encima del tope normal es que la insignia no tiene tope.
        const unlimited = EVENT_BADGES.has(Number(appid)) || level >= cap;
        return unlimited ? sets : Math.min(sets, cap - level);
    }

    // #endregion puro

    // #region utilidades

    const PREFIX = 'sit.';
    const store = {
        get(key, fallback) {
            try {
                return JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback;
            } catch {
                return fallback;
            }
        },
        set(key, value) {
            try {
                localStorage.setItem(PREFIX + key, JSON.stringify(value));
            } catch (e) {
                console.warn('[Toolbox] No se pudo guardar', key, e);
            }
        },
    };

    // Creador de elementos. Los textos van siempre por textContent, nunca como HTML.
    function el(tag, props, ...children) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(props || {})) {
            if (v === undefined || v === null) continue;
            if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
            else if (k === 'dataset') Object.assign(node.dataset, v);
            else if (k in node) node[k] = v;
            else node.setAttribute(k, v);
        }
        node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
        return node;
    }

    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

    function duration(seconds) {
        if (seconds < 60) return `${Math.ceil(seconds)} s`;
        const m = Math.round(seconds / 60);
        return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
    }

    function groupBy(list, keyFn) {
        const map = new Map();
        for (const x of list) {
            const k = keyFn(x);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(x);
        }
        return map;
    }

    // #endregion

    // #region cola de tareas y red

    class Cancelled extends Error {}

    let currentJob = null;
    let jobChain = Promise.resolve();

    // Las tareas van de una en una; si hay otra en marcha, esperan su turno.
    // fn recibe `job` y debe avisar del progreso con job.progress(hechos, total, texto).
    // critical: gasta, vende o regala. Antes de empezar se comprueba que la cuenta activa sigue siendo la misma.
    function runJob(title, fn, { critical = false } = {}) {
        if (currentJob) log(`${title}: en espera de que termine «${currentJob.title}».`);
        const run = async () => {
            const job = { title, stop: false, critical, started: Date.now(), progress: (d, t, txt) => ui.progress(job, d, t, txt) };
            currentJob = job;
            ui.progress(job, 0, 0, '');
            try {
                if (critical) await confirmAccount();
                return await fn(job);
            } catch (e) {
                if (e instanceof Cancelled) log(`${title}: detenido.`, 'warn');
                else {
                    console.error('[Toolbox]', e);
                    log(`${title}: ${e.message}`, 'err');
                }
                return undefined;
            } finally {
                currentJob = null;
                ui.idle();
            }
        };
        const p = jobChain.then(run);
        jobChain = p;
        return p;
    }

    // Una sola operación del panel a la vez, diálogos incluidos: un doble clic no puede encolarla dos veces.
    let busy = false;

    async function exclusive(fn) {
        if (busy) {
            log('Termina antes la operación que tienes a medias.', 'warn');
            return undefined;
        }
        busy = true;
        try {
            return await fn();
        } catch (e) {
            console.error('[Toolbox]', e);
            log(e.message, 'err');
            return undefined;
        } finally {
            busy = false;
        }
    }

    window.addEventListener('beforeunload', (e) => {
        if (currentJob && currentJob.critical) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    async function pause(ms) {
        const end = Date.now() + ms;
        for (;;) {
            if (currentJob && currentJob.stop) throw new Cancelled();
            const left = end - Date.now();
            if (left <= 0) return;
            await new Promise((r) => setTimeout(r, Math.min(left, 200)));
        }
    }

    // Separación mínima entre peticiones de cada tipo (ms). Bajarlas acaba en bloqueos 429 de Steam.
    const GAPS = { page: 700, inventory: 1500, market: 1100, overview: 3300, gems: 400, action: 700, sell: 1300 };
    const nextSlot = {};
    const BACKOFF = [30, 60, 120];

    const STEAM = 'https://steamcommunity.com';

    // Texto del error que manda Steam, sin etiquetas HTML.
    const steamMessage = (data) => clean(String((data && (data.message || data.strError)) || '').replace(/<[^>]*>/g, ' '));

    class HttpError extends Error {
        constructor(status, data) {
            super(steamMessage(data) || (status ? `Steam respondió con el error ${status}` : 'sin respuesta de Steam (comprueba la conexión y que la sesión siga abierta)'));
            this.status = status;
            // Corte o fallo de pasarela: no se sabe si la petición llegó a ejecutarse.
            this.unsure = !status || (status >= 502 && !data);
        }
    }

    async function request(url, { bucket = 'page', params, post, referrer, text = false } = {}) {
        const full = new URL(url, STEAM);
        // Las acciones llevan el identificador de sesión: jamás deben salir hacia otro sitio.
        if (full.origin !== STEAM) throw new Error('dirección no permitida');
        for (const [k, v] of Object.entries(params || {})) full.searchParams.set(k, v);

        for (let attempt = 0; ; attempt++) {
            const at = Math.max(Date.now(), nextSlot[bucket] || 0);
            nextSlot[bucket] = at + GAPS[bucket];
            await pause(at - Date.now());

            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), post ? 60000 : 30000);
            let res;
            let body;
            try {
                res = await fetch(full, {
                    method: post ? 'POST' : 'GET',
                    body: post ? new URLSearchParams(post) : undefined,
                    credentials: 'include',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    referrer,
                    signal: ctl.signal,
                });
                body = await res.text();
            } catch {
                // Una lectura se puede repetir sin riesgo; una acción no, porque quizá sí llegó a Steam.
                if (!post && attempt < 2) {
                    await pause(3000);
                    continue;
                }
                throw new HttpError(0);
            } finally {
                clearTimeout(timer);
            }

            // 429 = petición rechazada sin procesar: siempre es seguro reintentar.
            if (res.status === 429 && attempt < BACKOFF.length) {
                const wait = BACKOFF[attempt];
                log(`Steam pide ir más despacio. Espero ${wait} s y sigo…`, 'warn');
                nextSlot[bucket] = Date.now() + wait * 1000;
                continue;
            }
            if (text) {
                if (!res.ok) throw new HttpError(res.status);
                return { body, url: res.url };
            }
            let data = null;
            try {
                data = JSON.parse(body);
            } catch { /* no era JSON */ }
            if (!res.ok) throw new HttpError(res.status, data);
            return data;
        }
    }

    // #endregion

    // #region sesión, precios y comisiones

    let sessionPromise = null;

    // Cuenta con la que se abrió esta pestaña. Todas las pestañas comparten sesión: si se cambia de cuenta en otra,
    // lo que se ve aquí es de una cuenta y lo que se ejecutaría sería en la otra.
    let account = /^\d{17}$/.test(window.g_steamID) ? String(window.g_steamID) : null;

    // Relee la sesión en Steam justo antes de una acción irreversible. Falla si la cuenta ya no es la misma.
    function confirmAccount() {
        sessionPromise = null;
        return getSession();
    }

    // Lee de la página del inventario propio todo lo necesario: usuario, juegos y moneda del monedero.
    function getSession() {
        if (!sessionPromise) {
            sessionPromise = loadSession().catch((e) => {
                sessionPromise = null;
                throw e;
            });
        }
        return sessionPromise;
    }

    async function loadSession() {
        const { body: html, url } = await request('/my/inventory/', { text: true });
        const steamid = (/g_steamID\s*=\s*"(\d+)"/.exec(html) || [])[1];
        if (!steamid) throw new Error('no has iniciado sesión en Steam');
        if (account && account !== steamid) throw new Error('has cambiado de cuenta de Steam desde que abriste esta página. Recárgala para seguir; no se ha hecho nada');
        account = steamid;
        const persona = parseHtml(html).querySelector('#account_pulldown');
        accountLabel.textContent = `Cuenta: ${clean(persona && persona.textContent) || steamid}`;

        const cookie = (/(?:^|;\s*)sessionid=([^;]+)/.exec(document.cookie) || [])[1];
        const sessionid = cookie ? decodeURIComponent(cookie) : (/g_sessionID\s*=\s*"([^"]+)"/.exec(html) || [])[1];
        const fromPage = (/^https:\/\/steamcommunity\.com\/(?:id|profiles)\/[^/?#]+/.exec(url) || [])[0];
        const w = extractJson(html, 'g_rgWalletInfo') || window.g_rgWalletInfo || null;
        const currency = w ? Number(w.wallet_currency) || 0 : 0;

        const inventories = [];
        for (const app of Object.values(extractJson(html, 'g_rgAppContextData') || {})) {
            for (const ctx of Object.values(app.rgContexts || {})) {
                if (Number(ctx.asset_count) > 0) {
                    inventories.push({
                        appid: Number(app.appid),
                        contextid: String(ctx.id),
                        name: clean(app.name),
                        context: clean(ctx.name),
                        count: Number(ctx.asset_count),
                    });
                }
            }
        }
        inventories.sort((a, b) => (b.appid === 753) - (a.appid === 753) || a.name.localeCompare(b.name));

        return {
            steamid,
            sessionid,
            profile: fromPage || `https://steamcommunity.com/profiles/${steamid}`,
            currency,
            wallet: {
                floor: parseInt(w && w.wallet_market_minimum, 10) || 1,
                increment: parseInt(w && w.wallet_currency_increment, 10) || 1,
            },
            language: (/(?:^|;\s*)Steam_Language=([a-z]+)/.exec(document.cookie) || [])[1] || 'spanish',
            inventories,
        };
    }

    const feeCache = new Map();

    async function getFees(appid) {
        if (!feeCache.has(appid)) {
            let fees = { steam: 0.05, publisher: 0.1 };
            try {
                const d = await request('/market/ajaxfeestructure/', { bucket: 'market', params: { appid } });
                fees = { steam: parseFloat(d.steam_fee.fee_rate), publisher: parseFloat(d.publisher_fee.fee_rate) };
            } catch (e) {
                if (e instanceof Cancelled) throw e;
                log('No pude leer las comisiones del juego; uso las habituales (5 % + 10 %).', 'warn');
            }
            feeCache.set(appid, fees);
        }
        return feeCache.get(appid);
    }

    // Caché de precios: { "appid|hash": {
    //   l: última venta conocida, lt: su fecha (s), u: precio habitual, c: moneda, t: cuándo se consultó (ms),
    //   s: venta más baja ahora, b: mejor orden de compra, bt: cuándo se consultaron (solo al vender) } }
    const HOUR = 3600e3;
    const PRICE_TTL_VALUE = 24 * HOUR;
    const PRICE_TTL_SELL = 0.5 * HOUR;
    const MAX_PRICES = 8000;
    const prices = {};
    // Se descarta lo caducado, lo que no tenga la forma esperada y, si hay demasiado, lo más antiguo.
    Object.entries(store.get('sales', {}))
        .filter(([, p]) => p && ['l', 'c', 't', 'u'].every((k) => Number.isFinite(p[k])) && Date.now() - p.t < 14 * 24 * HOUR)
        .sort((a, b) => b[1].t - a[1].t)
        .slice(0, MAX_PRICES)
        .forEach(([k, p]) => { prices[k] = p; });
    localStorage.removeItem(`${PREFIX}prices`); // caché de la versión 1.0, con otro criterio de precio

    const priceKey = (appid, hash) => `${appid}|${hash}`;
    const cachedPrice = (item) => prices[priceKey(item.appid, item.hash)];
    const priceValue = (p) => (p ? p.l : 0);

    async function fetchLastSale(appid, hash, currency) {
        const p = { l: 0, lt: 0, u: 0, c: currency || 3, s: 0, b: 0, bt: 0, t: Date.now() };
        let history = null;
        try {
            history = await request('/market/pricehistory/', { bucket: 'market', params: { raw: 1, appid, market_hash_name: hash } });
        } catch (e) {
            // Sin historial (sesión, objeto raro…) se prueba abajo con la mediana de ventas del último día.
            if (!e.status || e.status === 429) throw e;
        }
        if (history && history.success && (!currency || !history.ecurrency || Number(history.ecurrency) === currency)) {
            const sale = lastSale(history.prices);
            if (sale) Object.assign(p, { l: sale.price, lt: sale.time, u: sale.usual, c: Number(history.ecurrency) || p.c });
            return p;
        }
        const o = await request('/market/priceoverview/', { bucket: 'overview', params: { appid, currency: p.c, market_hash_name: hash } });
        if (o && o.success) p.l = parseMoney(o.median_price);
        return p;
    }

    // Oferta y demanda actuales, para poder elegir otro precio al vender.
    async function fetchBook(p, appid, hash) {
        Object.assign(p, { s: 0, b: 0, bt: 0 });
        const r = await request('/market/orderbook', { bucket: 'market', params: { q: 'Load', qp: JSON.stringify([Number(appid), hash]) } });
        const book = r && r.data && r.data.success ? r.data.data : null;
        const usable = book && Number(book.eCurrency) === p.c;
        p.s = usable ? parseInt(book.amtMinSellOrder, 10) || 0 : 0;
        p.b = usable ? parseInt(book.amtMaxBuyOrder, 10) || 0 : 0;
        p.bt = Date.now();
    }

    // Garantiza que hay precio reciente para todos los objetos vendibles de la lista.
    // Con { book: true } consulta también la oferta y la demanda actuales.
    async function ensurePrices(job, items, ttl, onUpdate, { book = false } = {}) {
        const session = await getSession();
        const old = (time) => Date.now() - (time || 0) > ttl;
        const pending = new Map();
        for (const it of items) {
            if (!it.marketable) continue;
            const p = cachedPrice(it);
            const sale = !p || old(p.t) || (session.currency && p.c !== session.currency);
            if (sale || (book && old(p.bt))) pending.set(priceKey(it.appid, it.hash), { it, sale });
        }
        let done = 0;
        let failures = 0;
        const started = Date.now();
        try {
            for (const [key, { it, sale }] of pending) {
                const eta = done ? ((Date.now() - started) / done) * (pending.size - done) : pending.size * GAPS.market * (book ? 2 : 1);
                job.progress(done, pending.size, `Precios: ${done} de ${pending.size} · quedan unos ${duration(eta / 1000)}`);
                try {
                    if (sale) prices[key] = await fetchLastSale(it.appid, it.hash, session.currency);
                    if (book) await fetchBook(prices[key], it.appid, it.hash);
                    failures = 0;
                } catch (e) {
                    if (e instanceof Cancelled) throw e;
                    // Para vender, o si estaba en otra moneda, un precio viejo es peor que ninguno.
                    const p = prices[key];
                    if (p && sale && (book || (session.currency && p.c !== session.currency))) delete prices[key];
                    if (e.status === 429) throw new Error('Steam ha bloqueado temporalmente las consultas; prueba dentro de un rato');
                    log(`Sin precio para ${it.name}: ${e.message}`, 'warn');
                    if (++failures >= 5) throw new Error('demasiados fallos seguidos al pedir precios; prueba dentro de un rato');
                }
                done++;
                if (done % 20 === 0) {
                    store.set('sales', prices);
                    if (onUpdate) onUpdate();
                }
            }
        } finally {
            store.set('sales', prices);
            if (onUpdate) onUpdate();
        }
    }

    // #endregion

    // #region inventario

    // Pasa un objeto de Steam (a) con su descripción (d) al formato del script.
    const toItem = (a, d) => ({
        id: String(a.assetid),
        appid: Number(a.appid),
        contextid: String(a.contextid),
        amount: parseInt(a.amount, 10) || 1,
        name: clean(d.name) || 'Objeto sin nombre',
        hash: hashOf(d),
        // En los objetos de Steam, `type` incluye el juego de origen ("Cromo de X").
        detail: clean(d.type),
        icon: d.icon_url,
        type: itemType(a.appid, d),
        marketable: Boolean(d.marketable) && !d.sealed,
        tradable: Boolean(d.tradable) && !d.sealed,
        gem: gemInfo(d),
        feeApp: Number(d.market_fee_app) || 0,
        game: Number((/^app_(\d+)$/.exec(tagOf(d, 'Game')) || [])[1]) || Number(d.market_fee_app) || 0,
    });

    // Copias repetidas de una lista: todas menos una de cada.
    function duplicates(items) {
        const out = [];
        for (const list of groupBy(items, (it) => `${it.appid}|${it.hash}`).values()) out.push(...list.slice(1));
        return out;
    }

    async function loadInventory(job, inv) {
        const session = await getSession();
        const descriptions = new Map();
        const filters = new Map(); // lo que usan los filtros, compartido entre copias del mismo objeto
        const items = [];
        let start = null;
        for (;;) {
            job.progress(items.length, inv.count, `Cargando ${inv.name}: ${items.length} de ${inv.count}`);
            const params = { l: session.language, count: 2000 };
            if (start) params.start_assetid = start;
            const data = await request(`/inventory/${session.steamid}/${inv.appid}/${inv.contextid}`, { bucket: 'inventory', params });
            if (!data || !data.success) throw new Error(`Steam no ha devuelto el inventario de ${inv.name}; prueba dentro de un rato`);
            for (const d of data.descriptions || []) descriptions.set(`${d.classid}_${d.instanceid || 0}`, d);
            for (const a of data.assets || []) {
                const d = descriptions.get(`${a.classid}_${a.instanceid || 0}`);
                if (!d) continue;
                if (!filters.has(d)) filters.set(d, { tags: filterTags(d), text: filterText(d) });
                items.push(Object.assign(toItem(a, d), filters.get(d)));
            }
            if (!data.more_items || !data.last_assetid || data.last_assetid === start) break;
            start = data.last_assetid;
        }
        return items;
    }

    // Recorre una lista ejecutando una acción irreversible en cada elemento.
    // Para solo si falla 5 veces seguidas. Devuelve { done, unsure }: lo completado y lo que quizá se hizo
    // (Steam no contestó). Lo dudoso no debe quedar a un clic de repetirse.
    async function runActions(job, list, label, action) {
        const done = [];
        const unsure = [];
        let failures = 0;
        for (let i = 0; i < list.length; i++) {
            job.progress(i, list.length, `${label}: ${i} de ${list.length}`);
            await pause(0);
            try {
                const message = await action(list[i]);
                done.push(list[i]);
                failures = 0;
                log(message, 'ok');
            } catch (e) {
                if (e instanceof Cancelled) {
                    log(`Detenido: ${done.length} de ${list.length} completados.`, 'warn');
                    return { done, unsure };
                }
                const name = list[i].name;
                if (e.unsure) {
                    unsure.push(list[i]);
                    log(`${name}: Steam no contestó. Puede que sí se haya hecho; recarga para comprobarlo antes de repetir.`, 'err');
                } else log(`${name}: ${e.message}`, 'err');
                if (e.status === 429 || ++failures >= 5) {
                    log(e.status === 429 ? 'Steam ha bloqueado temporalmente las peticiones: paro aquí.' : 'Cinco fallos seguidos: paro aquí por precaución.', 'err');
                    return { done, unsure };
                }
            }
        }
        return { done, unsure };
    }

    function requireSuccess(data) {
        if (!data || Number(data.success) !== 1) throw new Error(steamMessage(data) || 'Steam ha rechazado la operación');
        return data;
    }

    const gemValues = new Map();

    async function loadGemValues(job, items) {
        const kinds = groupBy(items, (it) => `${it.gem.appid}_${it.gem.type}_${it.gem.border}`);
        let i = 0;
        for (const [key, list] of kinds) {
            job.progress(i, kinds.size, `Consultando gemas: ${i} de ${kinds.size}`);
            i++;
            if (gemValues.has(key)) continue;
            const g = list[0].gem;
            const d = await request('/auction/ajaxgetgoovalueforitemtype/', {
                bucket: 'gems',
                params: { appid: g.appid, item_type: g.type, border_color: g.border },
            });
            gemValues.set(key, (d && parseInt(d.goo_value, 10)) || 0);
        }
    }
    const gemsOf = (it) => gemValues.get(`${it.gem.appid}_${it.gem.type}_${it.gem.border}`) || 0;

    async function grindItem(it) {
        const session = await getSession();
        requireSuccess(await request(`${session.profile}/ajaxgrindintogoo/`, {
            bucket: 'action',
            post: {
                sessionid: session.sessionid, appid: it.gem.appid, assetid: it.id, contextid: it.contextid, goo_value_expected: gemsOf(it),
            },
        }));
        return `${it.name} → ${gemsOf(it)} gemas`;
    }

    async function unpackBooster(it) {
        const session = await getSession();
        const d = requireSuccess(await request(`${session.profile}/ajaxunpackbooster/`, {
            bucket: 'action',
            post: { sessionid: session.sessionid, appid: it.feeApp, communityitemid: it.id },
        }));
        const cards = (d.rgItems || []).map((c) => c.name + (c.foil ? ' (reluciente)' : ''));
        return `${it.name} → ${cards.join(', ') || 'abierto'}`;
    }

    async function sellItem(it, sellerPrice) {
        const session = await getSession();
        return requireSuccess(await request('/market/sellitem/', {
            bucket: 'sell',
            referrer: `${session.profile}/inventory/`,
            post: {
                sessionid: session.sessionid, appid: it.appid, contextid: it.contextid, assetid: it.id, amount: it.amount, price: sellerPrice,
            },
        }));
    }

    // #endregion

    // #region insignias

    const parseHtml = (html) => new DOMParser().parseFromString(html, 'text/html');

    function parseBadgeHref(href) {
        const m = /\/gamecards\/(\d+)/.exec(href || '');
        return m ? { appid: Number(m[1]), border: /[?&]border=1/.test(href) ? 1 : 0 } : null;
    }

    function badgeRowName(node) {
        const title = node && node.closest('.badge_row') && node.closest('.badge_row').querySelector('.badge_title');
        const text = title && [...title.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        return clean(text && text.textContent);
    }

    // Insignias con el botón "Listo para fabricar" dentro de una página /badges.
    function readyBadges(doc) {
        const out = [];
        for (const a of doc.querySelectorAll('a.badge_craft_button')) {
            const ref = parseBadgeHref(a.getAttribute('href'));
            if (ref) out.push({ ...ref, name: badgeRowName(a) || `Juego ${ref.appid}`, button: a });
        }
        return out;
    }

    // Lee nivel actual y juegos de cromos completos de la ficha de una insignia.
    async function loadBadge(ref) {
        const session = await getSession();
        const { body } = await request(`${session.profile}/gamecards/${ref.appid}/`, { text: true, params: ref.border ? { border: 1 } : {} });
        const doc = parseHtml(body);
        const counts = [...doc.querySelectorAll('.badge_card_set_card')].map((card) => {
            const qty = card.querySelector('.badge_card_set_text_qty');
            const n = qty && /\d+/.exec(qty.textContent.replace(/[.,\s]/g, ''));
            return n ? parseInt(n[0], 10) : Number(card.classList.contains('owned'));
        });
        const info = doc.querySelector('.badge_current .badge_info_description > div:nth-of-type(2)');
        const level = info && /\d+/.exec(info.textContent);
        const call = /Profile_CraftGameBadge\(([^)]*)\)/.exec(body.replace(/&quot;|&#0?39;/g, "'"));
        const series = call ? parseInt(call[1].split(',')[2], 10) : 1;
        const badge = {
            appid: ref.appid,
            border: ref.border,
            name: ref.name,
            level: level ? parseInt(level[0], 10) : 0,
            sets: counts.length ? Math.min(...counts) : 0,
            cards: counts.length,
            series: series || 1,
        };
        badge.max = craftableLevels(badge);
        return badge;
    }

    async function craftBadge(badge, levels) {
        const session = await getSession();
        const d = requireSuccess(await request(`${session.profile}/ajaxcraftbadge/`, {
            bucket: 'action',
            post: { sessionid: session.sessionid, appid: badge.appid, series: badge.series, border_color: badge.border, levels },
        }));
        const drops = (d.rgDroppedItems || []).map((x) => x.title).filter(Boolean);
        return `${badgeLabel(badge)}: +${plural(levels, 'nivel', 'niveles')}${drops.length ? ` · ${drops.join(', ')}` : ''}`;
    }

    // ---- Regalar cromos ----

    async function getFriends() {
        const session = await getSession();
        const { body } = await request(`${session.profile}/friends/`, { text: true });
        const found = new Map();
        for (const node of parseHtml(body).querySelectorAll('.friend_block_v2[data-steamid]')) {
            const id = node.dataset.steamid;
            if (!/^\d{17}$/.test(id) || id === session.steamid) continue;
            const box = node.querySelector('.friend_block_content');
            const text = box && [...box.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
            found.set(id, { id, name: clean(text && text.textContent) || id });
        }
        const friends = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
        // Amigos cuyo nombre se confunde con el de otro: posible suplantación.
        for (const twins of groupBy(friends, (x) => lookalikeKey(x.name)).values()) {
            for (const x of twins) x.twins = twins.filter((y) => y !== x);
        }
        return friends;
    }

    const offerUrl = (friend) => `https://steamcommunity.com/tradeoffer/new/?partner=${BigInt(friend.id) - 76561197960265728n}`;

    // Abre la página de oferta como haría una persona: confirma el destinatario y avisa de retenciones.
    async function checkTradePartner(friend) {
        const { body } = await request(offerUrl(friend), { text: true });
        const partner = (/g_ulTradePartnerSteamID\s*=\s*['"](\d+)['"]/.exec(body) || [])[1];
        if (partner !== friend.id) {
            const error = parseHtml(body).querySelector('#error_msg');
            throw new Error(clean(error && error.textContent) || `Steam no permite intercambiar con ${friend.name} ahora mismo`);
        }
        // Solo damos cosas: la retención que cuenta es la nuestra. null = la página no lo dice.
        const hold = /g_daysMyEscrow\s*=\s*(\d+)/.exec(body);
        return { hold: hold ? parseInt(hold[1], 10) : null };
    }

    async function sendGift(friend, items, message) {
        const session = await getSession();
        const side = (assets) => ({ assets, currency: [], ready: false });
        const offer = {
            newversion: true,
            version: items.length + 1,
            me: side(items.map((it) => ({ appid: it.appid, contextid: it.contextid, amount: 1, assetid: it.id }))),
            them: side([]),
        };
        const d = await request('/tradeoffer/new/send', {
            bucket: 'sell',
            referrer: offerUrl(friend),
            post: {
                sessionid: session.sessionid, serverid: 1, partner: friend.id, tradeoffermessage: message.slice(0, 128),
                json_tradeoffer: JSON.stringify(offer), captcha: '', trade_offer_create_params: '{}',
            },
        });
        if (!d || !d.tradeofferid) throw new Error(steamMessage(d) || 'Steam ha rechazado la oferta');
        return d;
    }

    // Cromos ya metidos en una oferta: siguen en el inventario hasta que se acepta, y no hay que ofrecerlos dos veces.
    const offered = new Set();

    // Para cada insignia, qué juegos completos e intercambiables hay ahora mismo en el inventario.
    async function loadGiftOptions(job, badges) {
        const session = await getSession();
        const inv = session.inventories.find((i) => i.appid === 753 && i.contextid === '6');
        if (!inv) throw new Error('no encuentro tu inventario de la comunidad de Steam');
        const items = await loadInventory(job, inv);
        const cards = groupBy(items.filter((it) => it.tradable && !offered.has(it.id) && (it.type === 'card' || it.type === 'foil')),
            (it) => `${it.game}_${it.type === 'foil' ? 1 : 0}`);
        return badges.map((badge) => ({ badge, ...completeSets(cards.get(`${badge.appid}_${badge.border}`) || [], badge.cards) }));
    }

    const badgeLabel = (b) => b.name + (b.border ? ' (reluciente)' : '');

    async function scanBadges(job) {
        const session = await getSession();
        const refs = new Map();
        let pages = 1;
        for (let p = 1; p <= pages; p++) {
            job.progress(p - 1, pages, `Leyendo insignias, página ${p} de ${pages}`);
            const { body } = await request(`${session.profile}/badges/`, { text: true, params: { p } });
            const doc = parseHtml(body);
            for (const a of doc.querySelectorAll('.profile_paging a.pagelink')) {
                pages = Math.max(pages, parseInt(a.textContent.replace(/\D/g, ''), 10) || 1);
            }
            for (const b of readyBadges(doc)) refs.set(`${b.appid}_${b.border}`, b);
        }
        const out = [];
        let i = 0;
        for (const ref of refs.values()) {
            job.progress(i++, refs.size, `Comprobando ${ref.name} (${i} de ${refs.size})`);
            try {
                const b = await loadBadge(ref);
                if (b.max > 0) out.push(b);
            } catch (e) {
                if (e instanceof Cancelled) throw e;
                log(`${ref.name}: ${e.message}`, 'err');
            }
        }
        return out;
    }

    // #endregion

    // #region interfaz

    const CSS = `
        :host { all: initial; }
        * { box-sizing: border-box; }
        .root { font: 14px/1.4 "Motiva Sans", Arial, sans-serif; color: #dcdedf; }
        button, select, input { font: inherit; color: inherit; }
        button { background: #3d4450; border: 0; border-radius: 3px; padding: 6px 12px; cursor: pointer; }
        button:hover:not(:disabled) { background: #67707b; }
        button:disabled { opacity: .45; cursor: default; }
        button.primary { background: #1a73c7; color: #fff; }
        button.primary:hover:not(:disabled) { background: #2d8ae0; }
        button.danger { background: #a33a2b; color: #fff; }
        button.danger:hover:not(:disabled) { background: #c04a39; }
        select, input[type=text], input[type=number] { background: #101822; border: 1px solid #3d4450; border-radius: 3px; padding: 5px 8px; }
        select { max-width: 320px; }
        :focus-visible { outline: 2px solid #66c0f4; outline-offset: 1px; }
        .launch { position: fixed; right: 18px; bottom: 18px; z-index: 9000; background: #1a73c7; color: #fff; padding: 10px 16px; box-shadow: 0 2px 10px #000a; }
        .panel { position: fixed; inset: 24px; z-index: 9001; background: #171d25; border: 1px solid #3d4450; border-radius: 6px; display: flex; flex-direction: column; box-shadow: 0 0 0 100vmax #000a; }
        .panel[hidden], .launch[hidden] { display: none; }
        .tabs { display: flex; align-items: center; gap: 4px; padding: 10px 14px; border-bottom: 1px solid #2a323d; }
        .tabs strong { margin-right: 16px; font-size: 16px; color: #fff; }
        .tabs button { background: none; }
        .tabs button[aria-selected=true] { background: #2a323d; color: #fff; }
        .tabs .account { margin-left: auto; padding-right: 8px; }
        .danger-text { color: #ff7b6b; }
        a { color: #66c0f4; }
        .view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
        .view[hidden] { display: none; }
        .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; }
        .bar .push { margin-left: auto; }
        .scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px 14px 14px; }
        .muted { color: #8b929a; }
        .tags-box { display: flex; flex-wrap: wrap; gap: 12px 24px; max-height: 34vh; overflow: auto; padding: 6px 14px 10px; border-bottom: 1px solid #2a323d; }
        .tags-box[hidden], .tags-box:empty, .tags-box label[hidden] { display: none; }
        .tags-box fieldset { border: 0; margin: 0; padding: 0; min-width: 150px; max-width: 280px; }
        .tags-box legend { padding: 0 0 4px; color: #fff; }
        .tags-box label { display: block; cursor: pointer; font-size: 13px; }
        .tags-box input { margin: 0 6px 0 0; vertical-align: -2px; }
        .tags-box button { background: none; color: #66c0f4; padding: 2px 0; font-size: 13px; }
        .empty { padding: 40px; text-align: center; color: #8b929a; }
        .empty:empty { display: none; }
        .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 6px; user-select: none; }
        .tile { position: relative; height: 122px; background: #222b35; border: 2px solid transparent; border-radius: 4px; padding: 4px; cursor: pointer; text-align: center; overflow: hidden; content-visibility: auto; contain-intrinsic-size: 96px 122px; }
        .tile:hover { background: #2d3844; }
        .tile.on { border-color: #66c0f4; background: #23455f; }
        .tile img { width: 72px; height: 72px; object-fit: contain; pointer-events: none; }
        .tile .n { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .tile .p { font-size: 11px; color: #a3cf06; }
        .tile .q { position: absolute; top: 3px; right: 5px; font-size: 11px; background: #000a; padding: 0 4px; border-radius: 3px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { padding: 6px 8px; text-align: left; border-bottom: 1px solid #2a323d; }
        th { position: sticky; top: 0; background: #171d25; color: #8b929a; font-weight: normal; }
        .num { text-align: right; font-variant-numeric: tabular-nums; }
        td input[type=text], td input[type=number] { width: 90px; text-align: right; }
        .total { font-size: 26px; color: #fff; }
        .foot { border-top: 1px solid #2a323d; padding: 8px 14px; }
        .job { display: flex; align-items: center; gap: 12px; }
        .job[hidden] { display: none; }
        .job progress { flex: 1; height: 8px; accent-color: #66c0f4; }
        .log { height: 96px; overflow: auto; font-size: 12px; margin-top: 6px; }
        .log .ok { color: #a3cf06; } .log .warn { color: #e5b143; } .log .err { color: #ff7b6b; }
        .modal { position: fixed; inset: 0; z-index: 9002; background: #000b; display: flex; align-items: center; justify-content: center; }
        .box { background: #1f2731; border: 1px solid #4a5360; border-radius: 6px; width: min(860px, 92vw); max-height: 88vh; display: flex; flex-direction: column; }
        .box h2 { margin: 0; padding: 14px 16px; font-size: 18px; color: #fff; }
        .box th { background: #1f2731; }
        .box .bar.end { justify-content: flex-end; }
        .friends { width: 100%; max-width: none; height: 150px; }
        .grow { flex: 1; }
        .notes > div + div { margin-top: 8px; }
        .native { margin: 0 0 10px; background: #171d25; border: 1px solid #3d4450; border-radius: 4px; padding: 4px 0; }
        .native .bar { padding: 5px 12px; }
        .native button[aria-pressed=true] { background: #1a73c7; color: #fff; }
        .native button[hidden], .native .bar[hidden] { display: none; }
        .native .job { padding: 5px 12px; }
        .native .ok { color: #a3cf06; } .native .warn { color: #e5b143; } .native .err { color: #ff7b6b; }
    `;

    const host = el('div', { id: 'sit-host' });
    const shadow = host.attachShadow({ mode: 'open' });
    const logBox = el('div', { className: 'log', role: 'log' });
    const jobText = el('span', {});
    const jobBar = el('progress', { max: 1, value: 0 });
    const newStopButton = () => el('button', {
        className: 'danger',
        onclick: (e) => {
            if (currentJob) currentJob.stop = true;
            e.target.disabled = true;
        },
    }, 'Detener');
    const stopButton = newStopButton();
    const jobRow = el('div', { className: 'job', hidden: true }, jobText, jobBar, stopButton);
    const launch = el('button', { className: 'launch', onclick: () => ui.open() }, 'Toolbox');

    const accountLabel = el('span', { className: 'account muted' });
    let errorCount = 0;

    function log(message, kind) {
        if (kind === 'err') errorCount++;
        const time = new Date().toLocaleTimeString('es-ES');
        logBox.append(el('div', { className: kind || '' }, `${time}  ${clean(message)}`));
        while (logBox.childElementCount > 1000) logBox.firstChild.remove();
        logBox.scrollTop = logBox.scrollHeight;
        nativeView.note(message, kind);
    }

    const views = {};
    const tabButtons = {};
    const ui = {
        open(tab) {
            panel.hidden = false;
            launch.hidden = true;
            ui.show(tab || ui.tab || 'inventory');
        },
        close() {
            panel.hidden = true;
            launch.hidden = false;
        },
        show(tab) {
            ui.tab = tab;
            for (const [k, v] of Object.entries(views)) v.hidden = k !== tab;
            for (const [k, b] of Object.entries(tabButtons)) b.setAttribute('aria-selected', String(k === tab));
            if (tab === 'inventory') inventoryView.start();
        },
        progress(job, done, total, text) {
            jobRow.hidden = false;
            stopButton.disabled = job.stop;
            jobText.textContent = text || job.title;
            jobBar.max = total || 1;
            jobBar.value = Math.min(done, total || 1);
            launch.textContent = `Toolbox · ${total ? Math.floor((100 * done) / total) : 0} %`;
            nativeView.progress(job, jobText.textContent, jobBar.value, jobBar.max);
        },
        idle() {
            jobRow.hidden = true;
            launch.textContent = 'Toolbox';
            nativeView.progress(null);
        },
    };

    // Ventana modal. build(close) devuelve el contenido; la promesa se resuelve con lo que reciba close().
    function modal(title, build) {
        return new Promise((resolve) => {
            const behind = [...root.children].filter((n) => !n.inert);
            const before = shadow.activeElement;
            const close = (value) => {
                overlay.remove();
                for (const n of behind) n.inert = false;
                if (before) before.focus();
                document.removeEventListener('keydown', onKey, true);
                resolve(value);
            };
            const onKey = (e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    close(null);
                }
            };
            const overlay = el('div', { className: 'modal' }, el('div', { className: 'box', role: 'dialog', 'aria-label': title }, el('h2', {}, title), ...build(close)));
            document.addEventListener('keydown', onKey, true);
            root.append(overlay);
            // Con el diálogo abierto, el teclado no debe poder pulsar los botones de detrás.
            for (const n of behind) n.inert = true;
            const first = overlay.querySelector('input:not(:disabled), select, button');
            if (first) first.focus();
        });
    }

    function confirmList(title, intro, headers, rows, accept) {
        return modal(title, (close) => [
            el('div', { className: 'bar' }, intro),
            el('div', { className: 'scroll' }, el('table', {},
                el('thead', {}, el('tr', {}, headers.map((h, i) => el('th', { className: i ? 'num' : '' }, h)))),
                el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el('td', { className: i ? 'num' : '' }, String(c)))))))),
            el('div', { className: 'bar end' },
                el('button', { onclick: () => close(null) }, 'Cancelar'),
                el('button', { className: 'danger', onclick: () => close(true) }, accept)),
        ]);
    }

    // ---- Pestaña Inventario ----

    // Pone al día los botones de acción de una vista según lo seleccionado. Devuelve su valor ('' si no se conoce).
    function actionButtons(view, items) {
        const set = (button, label, n) => {
            button.textContent = `${label} (${n})`;
            button.disabled = !n;
        };
        set(view.sellButton, 'Vender', items.filter((it) => it.marketable).length);
        set(view.gemButton, 'Convertir en gemas', items.filter((it) => it.gem).length);
        set(view.openButton, 'Abrir sobres', items.filter((it) => it.type === 'booster').length);
        let value = 0;
        let currency = 0;
        for (const it of items) {
            const p = it.marketable && cachedPrice(it);
            if (p) {
                value += priceValue(p) * it.amount;
                currency = p.c;
            }
        }
        return value ? formatMoney(value, currency) : '';
    }

    const inventoryView = {
        started: false,
        inv: null,
        items: [],
        visible: [],
        tags: new Map(), // etiquetas marcadas: categoría → Set
        expanded: new Set(), // categorías con «Mostrar más» pulsado
        selected: new Set(),
        anchor: null,

        build() {
            this.source = el('select', { 'aria-label': 'Inventario', onchange: () => this.load() });
            this.search = el('input', { type: 'text', placeholder: 'Buscar por nombre, juego o descripción', 'aria-label': 'Buscar', oninput: () => this.render() });
            this.tagButton = el('button', { onclick: () => {
                this.tagBox.hidden = !this.tagBox.hidden;
                store.set('filters', !this.tagBox.hidden);
                this.tagState();
            } });
            this.clearButton = el('button', { onclick: () => {
                this.search.value = '';
                this.tags.clear();
                this.buildTags();
                this.render();
            } }, 'Quitar filtros');
            this.tagBox = el('div', { className: 'tags-box', hidden: !store.get('filters', false) });
            this.sort = el('select', { 'aria-label': 'Orden', onchange: () => this.render() },
                el('option', { value: '' }, 'Más recientes'),
                el('option', { value: 'name' }, 'Nombre'),
                el('option', { value: 'game' }, 'Juego'),
                el('option', { value: 'high' }, 'Precio: de mayor a menor'),
                el('option', { value: 'low' }, 'Precio: de menor a mayor'));
            this.info = el('span', { className: 'muted' });
            this.grid = el('div', { className: 'grid', onclick: (e) => this.click(e) });
            this.message = el('div', { className: 'empty' });
            this.sellButton = el('button', { className: 'primary', onclick: () => exclusive(() => this.act(sellItems)) });
            this.gemButton = el('button', { onclick: () => exclusive(() => this.act(grindItems)) });
            this.openButton = el('button', { onclick: () => exclusive(() => this.act(unpackItems)) });
            return el('div', { className: 'view' },
                el('div', { className: 'bar' }, this.source, this.search, this.tagButton, this.clearButton, this.sort,
                    el('button', { onclick: () => this.reload() }, 'Recargar'),
                    el('button', { onclick: () => this.priceAll() }, 'Ver precios')),
                this.tagBox,
                el('div', { className: 'bar' },
                    el('button', { onclick: () => this.select(this.visible) }, 'Seleccionar visibles'),
                    el('button', { title: 'Selecciona las copias repetidas y deja una de cada', onclick: () => this.select(duplicates(this.visible)) }, 'Seleccionar repetidos'),
                    el('button', { onclick: () => this.select([]) }, 'Quitar selección'),
                    this.info,
                    el('span', { className: 'push' }), this.sellButton, this.gemButton, this.openButton),
                el('div', { className: 'scroll' }, this.message, this.grid));
        },

        // Relee también la lista de inventarios: puede haber alguno nuevo desde que se abrió la página.
        reload() {
            sessionPromise = null;
            this.started = false;
            this.start();
        },

        start() {
            if (this.started) return;
            this.started = true;
            this.message.textContent = 'Cargando…';
            runJob('Leer inventarios', async () => {
                const s = await getSession();
                const current = this.source.value;
                this.source.replaceChildren(...s.inventories.map((i) => el('option', { value: `${i.appid}_${i.contextid}` }, `${i.name} · ${i.context} (${i.count})`)));
                if (current && s.inventories.some((i) => `${i.appid}_${i.contextid}` === current)) this.source.value = current;
                if (!s.currency) log('No encuentro la moneda de tu monedero: podrás ver precios, pero no vender.', 'warn');
                return s;
            }).then((s) => {
                if (!s) {
                    this.started = false;
                    this.message.textContent = 'No se ha podido leer tu inventario. Mira el registro de abajo y vuelve a pulsar la pestaña.';
                } else if (!s.inventories.length) this.message.textContent = 'No hay objetos en tus inventarios.';
                else {
                    // Si la página abierta apunta a un juego (#730), empieza por él.
                    const app = Number((/^#(\d+)/.exec(location.hash) || [])[1]);
                    const inv = !this.inv && s.inventories.find((i) => i.appid === app);
                    if (inv) this.source.value = `${inv.appid}_${inv.contextid}`;
                    this.load();
                }
            });
        },

        async load() {
            const wanted = this.source.value;
            if (wanted === '') return;
            this.items = [];
            this.selected.clear();
            // Al recargar el mismo inventario se conservan los filtros; al cambiar a otro, no.
            if (!this.inv || `${this.inv.appid}_${this.inv.contextid}` !== wanted) {
                this.search.value = '';
                this.tags.clear();
                this.expanded.clear();
                this.tagBox.replaceChildren();
            }
            this.render();
            this.message.textContent = 'Cargando…';
            const items = await runJob('Cargar inventario', async (job) => {
                const s = await getSession();
                this.inv = s.inventories.find((i) => `${i.appid}_${i.contextid}` === wanted);
                return loadInventory(job, this.inv);
            });
            if (this.source.value !== wanted) return;
            this.items = items || [];
            this.message.textContent = '';
            if (items) this.buildTags();
            this.render();
            if (!items) this.message.textContent = 'No se ha podido cargar. Pulsa Recargar para reintentarlo.';
        },

        // Filtros avanzados, con las categorías, etiquetas y cantidades de Steam.
        buildTags() {
            const groups = new Map();
            for (const it of this.items) {
                for (const t of it.tags) {
                    if (!groups.has(t.category)) groups.set(t.category, { name: t.group, tags: new Map() });
                    const { tags } = groups.get(t.category);
                    if (!tags.has(t.id)) tags.set(t.id, { ...t, count: 0 });
                    tags.get(t.id).count++;
                }
            }
            // Una etiqueta que ya no tiene objetos no puede seguir filtrando sin verse.
            for (const [category, ids] of this.tags) {
                for (const id of [...ids]) if (!groups.has(category) || !groups.get(category).tags.has(id)) ids.delete(id);
            }
            this.tagBox.replaceChildren(...[...groups].map(([category, group]) => {
                const chosen = this.tags.get(category) || new Set();
                this.tags.set(category, chosen);
                const sorted = [...group.tags.values()].sort((a, b) => a.name.localeCompare(b.name));
                const rows = sorted.map((t) => el('label', {},
                    el('input', { type: 'checkbox', checked: chosen.has(t.id), onchange: (e) => {
                        chosen[e.target.checked ? 'add' : 'delete'](t.id);
                        this.render();
                    } }),
                    el('span', { style: t.color ? `color:${t.color}` : '' }, t.name), el('span', { className: 'muted' }, ` (${t.count})`)));
                // Igual que Steam: a partir de ocho etiquetas se enseñan cuatro. Lo marcado se ve siempre.
                const extra = rows.length > 7 && !this.expanded.has(category) ? rows.filter((r, i) => i >= 4 && !chosen.has(sorted[i].id)) : [];
                for (const r of extra) r.hidden = true;
                return el('fieldset', {}, el('legend', {}, group.name), rows,
                    extra.length > 0 && el('button', { onclick: (e) => {
                        this.expanded.add(category);
                        for (const r of extra) r.hidden = false;
                        e.target.remove();
                    } }, `+ Mostrar más (${extra.length})`));
            }));
        },

        tagState() {
            const active = [...this.tags.values()].reduce((n, ids) => n + ids.size, 0);
            this.tagButton.textContent = `${this.tagBox.hidden ? 'Mostrar' : 'Ocultar'} filtros avanzados${active ? ` (${plural(active, 'activo', 'activos')})` : ''}`;
            this.tagButton.setAttribute('aria-expanded', String(!this.tagBox.hidden));
            this.clearButton.disabled = !active && !this.search.value;
        },

        render() {
            const text = this.search.value.trim();
            this.visible = this.items.filter((it) => matchesFilter(it, text, this.tags));
            this.tagState();
            const price = (it) => (it.marketable ? priceValue(cachedPrice(it)) : 0);
            const sorters = {
                name: (a, b) => a.name.localeCompare(b.name),
                game: (a, b) => a.detail.localeCompare(b.detail) || a.name.localeCompare(b.name),
                high: (a, b) => price(b) - price(a),
                // Los que no tienen precio van al final, no como si valieran cero.
                low: (a, b) => (price(a) || Infinity) - (price(b) || Infinity) || 0,
            };
            if (sorters[this.sort.value]) this.visible.sort(sorters[this.sort.value]);
            // Lo que deja de verse se deselecciona: nunca se actúa sobre algo oculto por un filtro.
            const shown = new Set(this.visible.map((it) => it.id));
            for (const id of [...this.selected]) if (!shown.has(id)) this.selected.delete(id);
            this.anchor = null;

            this.grid.replaceChildren(...this.visible.map((it, i) => {
                const p = it.marketable ? cachedPrice(it) : null;
                return el('div', { className: `tile${this.selected.has(it.id) ? ' on' : ''}`, title: `${it.name}\n${it.detail}`, dataset: { i } },
                    el('img', { loading: 'lazy', alt: '', src: `https://community.fastly.steamstatic.com/economy/image/${it.icon}/96fx96f` }),
                    it.amount > 1 && el('span', { className: 'q' }, `×${it.amount}`),
                    el('div', { className: 'n' }, it.name),
                    el('div', { className: 'p' }, priceValue(p) ? formatMoney(priceValue(p), p.c) : ''));
            }));
            if (this.items.length) this.message.textContent = this.visible.length ? '' : 'Ningún objeto cumple los filtros.';
            this.update();
        },

        update() {
            const sel = this.chosen();
            const value = actionButtons(this, sel);
            this.info.textContent = `${sel.length} de ${this.visible.length} seleccionados${value ? ` · ${value}` : ''}`;
        },

        click(e) {
            const tile = e.target.closest('.tile');
            if (!tile) return;
            const i = Number(tile.dataset.i);
            const on = !this.selected.has(this.visible[i].id);
            const from = e.shiftKey && this.anchor !== null ? this.anchor : i;
            for (let n = Math.min(from, i); n <= Math.max(from, i); n++) {
                this.selected[on ? 'add' : 'delete'](this.visible[n].id);
                this.grid.children[n].classList.toggle('on', on);
            }
            this.anchor = i;
            this.update();
        },

        select(list) {
            this.selected = new Set(list.map((it) => it.id));
            this.visible.forEach((it, i) => this.grid.children[i].classList.toggle('on', this.selected.has(it.id)));
            this.update();
        },

        chosen() {
            return this.visible.filter((it) => this.selected.has(it.id));
        },

        // Quita lo ya hecho y lo dudoso. El identificador solo es único dentro de cada juego.
        remove({ done, unsure }) {
            const gone = new Set([...done, ...unsure].map((it) => `${it.appid}_${it.id}`));
            this.items = this.items.filter((it) => !gone.has(`${it.appid}_${it.id}`));
            this.buildTags();
            this.render();
        },

        priceAll() {
            const items = this.visible;
            runJob('Consultar precios', (job) => ensurePrices(job, items, PRICE_TTL_VALUE, () => this.updatePrices()))
                .then(() => ['high', 'low'].includes(this.sort.value) && this.render());
        },

        // Refresca solo los precios pintados, sin perder la posición ni la selección.
        updatePrices() {
            this.visible.forEach((it, i) => {
                const p = it.marketable && cachedPrice(it);
                const tile = this.grid.children[i];
                if (tile && priceValue(p)) tile.querySelector('.p').textContent = formatMoney(priceValue(p), p.c);
            });
            this.update();
        },

        // Ejecuta una acción sobre lo seleccionado y quita de la lista lo que ya no está.
        async act(action) {
            const result = await action(this.chosen(), () => this.updatePrices());
            if (result) this.remove(result);
        },
    };

    // ---- Acciones con varios objetos, comunes al panel y a la página de Steam ----
    // Piden confirmación y devuelven { done, unsure }, o nada si no se ha llegado a actuar.

    async function grindItems(chosen) {
        const items = chosen.filter((it) => it.gem);
        const list = await runJob('Consultar gemas', async (job) => {
            await loadGemValues(job, items);
            return items.filter((it) => gemsOf(it) > 0);
        });
        if (!list) return null;
        if (!list.length) {
            log('Ninguno de los objetos seleccionados da gemas.', 'warn');
            return null;
        }
        const total = list.reduce((n, it) => n + gemsOf(it), 0);
        const rows = [...groupBy(list, (it) => it.hash).values()].map((g) => {
            const p = g[0].marketable ? cachedPrice(g[0]) : null;
            return [g[0].name, g.length, gemsOf(g[0]), priceValue(p) ? formatMoney(priceValue(p), p.c) : '–'];
        });
        const ok = await confirmList('Convertir en gemas',
            `${plural(list.length, 'objeto se destruirá', 'objetos se destruirán')} y recibirás ${total} gemas. No se puede deshacer.`,
            ['Objeto', 'Cantidad', 'Gemas por unidad', 'Última venta'], rows, `Convertir ${list.length}`);
        if (!ok) return null;
        return runJob('Convertir en gemas', (job) => runActions(job, list, 'Convirtiendo en gemas', grindItem), { critical: true });
    }

    async function unpackItems(chosen) {
        const list = chosen.filter((it) => it.type === 'booster');
        const rows = [...groupBy(list, (it) => it.hash).values()].map((g) => [g[0].name, g.length]);
        const ok = await confirmList('Abrir sobres', `Se abrirán ${plural(list.length, 'sobre', 'sobres')}. No se puede deshacer.`, ['Sobre', 'Cantidad'], rows, `Abrir ${list.length}`);
        if (!ok) return null;
        const result = await runJob('Abrir sobres', (job) => runActions(job, list, 'Abriendo sobres', unpackBooster), { critical: true });
        if (result && result.done.length) log('Recarga el inventario para ver los cromos nuevos.');
        return result;
    }

    async function sellItems(chosen, onPrices) {
        const items = chosen.filter((it) => it.marketable);
        const ready = await runJob('Preparar venta', async (job) => {
            const session = await getSession();
            if (!session.currency) throw new Error('no encuentro la moneda de tu monedero, así que no puedo poner precios con seguridad');
            await ensurePrices(job, items, PRICE_TTL_SELL, onPrices, { book: true });
            return { session, fees: await getFees(items[0].appid) };
        });
        if (!ready) return null;
        const plan = await sellDialog(items, ready.session, ready.fees);
        if (!plan || !plan.length) return null;
        const cheap = [...groupBy(plan.filter((row) => row.serious), (row) => row.item.hash).values()];
        if (cheap.length) {
            const money = (cents) => (cents ? formatMoney(cents, ready.session.currency) : '–');
            const ok = await confirmList('Precios sospechosos',
                'Vas a vender esto muy por debajo de lo habitual. Alguien puede haber forzado la última venta a un precio falso para comprártelo barato.',
                ['Objeto', 'Unidades', 'Tu precio', 'Precio habitual', 'Mejor compra'],
                cheap.map(([row, ...more]) => [row.name, more.length + 1, money(row.buyer), money(row.price.u), money(row.price.b)]), 'Vender igualmente');
            if (!ok) return null;
        }
        const { session, fees } = ready;
        let confirmations = 0;
        let net = 0;
        const result = await runJob('Poner a la venta', (job) => runActions(job, plan, 'Poniendo a la venta', async (row) => {
            const r = await sellItem(row.item, row.seller);
            if (r.requires_confirmation) confirmations++;
            net += row.seller * row.item.amount;
            const units = row.item.amount > 1 ? ` ×${row.item.amount}` : '';
            return `${row.name}${units} a la venta por ${formatMoney(buyerPays(row.seller, fees, session.wallet), session.currency)} (recibes ${formatMoney(row.seller, session.currency)}${units ? ' por unidad' : ''})`;
        }), { critical: true });
        if (!result) return null;
        const { done, unsure } = result;
        log(`${plural(done.length, 'objeto puesto', 'objetos puestos')} a la venta. Si se venden todos recibirás ${formatMoney(net, session.currency)}.`, 'ok');
        if (confirmations) log(`${plural(confirmations, 'venta pendiente', 'ventas pendientes')} de confirmar en la app móvil de Steam.`, 'warn');
        return { done: done.map((row) => row.item), unsure: unsure.map((row) => row.item) };
    }

    // Diálogo de venta: una fila por objeto distinto con precio editable. Devuelve [{ item, name, seller }].
    function sellDialog(items, session, fees) {
        const { wallet, currency } = session;
        const toText = (cents) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');
        const rows = [...groupBy(items, (it) => it.hash).values()].map((list) => ({
            list,
            units: list.reduce((n, it) => n + it.amount, 0),
            price: cachedPrice(list[0]),
        }));
        return modal('Vender en el mercado', (close) => {
            const strategy = el('select', { onchange: () => fill() },
                el('option', { value: 'last' }, 'Último precio de venta'),
                el('option', { value: 'match' }, 'Igualar el más barato ahora'),
                el('option', { value: 'under' }, 'Un céntimo menos que el más barato'),
                el('option', { value: 'instant' }, 'Venta inmediata (mejor orden de compra)'));
            const summary = el('span', {});
            const accept = el('button', { className: 'primary', onclick: () => {
                const plan = [];
                for (const r of rows) if (r.seller) for (const item of r.list) plan.push({ item, name: item.name, seller: r.seller, buyer: r.buyer, price: r.price, serious: r.serious });
                close(plan);
            } });

            const refresh = () => {
                let count = 0;
                let net = 0;
                for (const r of rows) {
                    const empty = !r.input.value.trim();
                    const cents = empty ? 0 : parsePriceInput(r.input.value);
                    const p = r.price || {};
                    const warning = cents ? priceWarning(cents, { usual: p.u, bid: p.b }, wallet.floor) : null;
                    r.buyer = cents;
                    r.serious = Boolean(warning && warning.serious);
                    r.note.textContent = warning ? `${warning.text}${warning.serious && p.u ? ` (${formatMoney(p.u, currency)})` : ''}` : '';
                    // Steam exige que el comprador pague al menos tres veces el mínimo.
                    r.seller = cents >= 3 * wallet.floor ? sellerGets(cents, fees, wallet) : 0;
                    r.out.textContent = r.seller ? formatMoney(r.seller, currency) : empty ? 'No se vende' : Number.isNaN(cents) ? 'Precio no válido' : 'Por debajo del mínimo';
                    if (r.seller) {
                        count += r.list.length;
                        net += r.seller * r.units;
                    }
                }
                summary.textContent = `Recibirás ${formatMoney(net, currency)} si se vende todo.`;
                accept.textContent = `Poner a la venta (${count})`;
                accept.disabled = !count;
            };
            const fill = () => {
                for (const r of rows) {
                    const p = r.price || { l: 0, s: 0, b: 0 };
                    const target = { last: p.l, match: p.s, under: p.s - wallet.increment, instant: p.b }[strategy.value];
                    r.input.value = toText(Math.max(target, 0));
                }
                refresh();
            };
            const body = rows.map((r) => {
                r.input = el('input', { type: 'text', inputMode: 'decimal', 'aria-label': `Precio de ${r.list[0].name}`, oninput: refresh });
                r.out = el('span', {});
                r.note = el('div', { className: 'danger-text' });
                const p = r.price;
                return el('tr', {},
                    el('td', {}, r.list[0].name, el('div', { className: 'muted' }, r.list[0].detail)),
                    el('td', { className: 'num' }, String(r.units)),
                    el('td', { className: 'num' }, p && p.l ? formatMoney(p.l, p.c) : 'Sin ventas',
                        el('div', { className: 'muted' }, p && p.lt ? new Date(p.lt * 1000).toLocaleDateString('es-ES') : '')),
                    el('td', { className: 'num' }, p && p.s ? formatMoney(p.s, p.c) : '–'),
                    el('td', { className: 'num' }, p && p.b ? formatMoney(p.b, p.c) : '–'),
                    el('td', { className: 'num' }, r.input, r.note),
                    el('td', { className: 'num' }, r.out));
            });
            fill();
            return [
                el('div', { className: 'bar' }, 'Precio:', strategy, el('span', { className: 'muted' }, 'Deja un precio vacío para no vender ese objeto.')),
                el('div', { className: 'scroll' }, el('table', {},
                    el('thead', {}, el('tr', {}, ['Objeto', 'Unidades', 'Última venta', 'Más barato ahora', 'Mejor compra', 'Paga el comprador', 'Recibes por unidad'].map((h, i) => el('th', { className: i ? 'num' : '' }, h)))),
                    el('tbody', {}, body))),
                el('div', { className: 'bar end' }, summary, el('button', { onclick: () => close(null) }, 'Cancelar'), accept),
            ];
        });
    }

    // ---- Regalar cromos a un amigo ----

    // Elegir destinatario y cantidad. Devuelve { friend, gifts: [{ badge, sets, items }] }.
    function giftDialog(options, people) {
        let chosen = store.get(`friend.${account}`, '');
        const gifted = store.get(`gifted.${account}`, {});
        const rows = options.map((o) => ({ ...o, want: Math.min(o.max, EVENT_BADGES.has(o.badge.appid) ? o.max : o.badge.border ? 1 : 5) }));
        return modal('Regalar cromos', (close) => {
            const list = el('select', { className: 'friends', size: 7, 'aria-label': 'Amigo', onchange: () => {
                chosen = list.value;
                refresh();
            } });
            const search = el('input', { type: 'text', className: 'grow', placeholder: 'Buscar amigo', 'aria-label': 'Buscar amigo', oninput: () => fill() });
            const summary = el('span', { className: 'muted' });
            const accept = el('button', { className: 'primary', onclick: () => {
                const friend = people.find((f) => f.id === list.value);
                store.set(`friend.${account}`, friend.id);
                close({ friend, gifts: rows.filter((r) => r.want > 0).map((r) => ({ badge: r.badge, sets: r.want, items: r.pick(r.want) })) });
            } });
            const refresh = () => {
                const friend = people.find((f) => f.id === list.value);
                const count = rows.reduce((n, r) => n + r.want * r.badge.cards, 0);
                const before = friend && gifted[friend.id];
                summary.textContent = friend ? `Para ${friend.name} (SteamID ${friend.id})${before ? `. Último regalo: ${new Date(before.t).toLocaleDateString('es-ES')}` : ''}` : 'Elige un amigo.';
                accept.textContent = `Enviar oferta (${plural(count, 'cromo', 'cromos')})`;
                accept.disabled = !friend || !count;
            };
            const fill = () => {
                const q = search.value.trim().toLowerCase();
                list.replaceChildren(...people.filter((f) => f.name.toLowerCase().includes(q)).map((f) => el('option', { value: f.id }, f.twins.length ? `${f.name} (${f.id})` : f.name)));
                list.value = chosen; // si la búsqueda lo oculta, no queda nadie elegido hasta que vuelva a verse
                refresh();
            };
            fill();
            const body = rows.map((r) => el('tr', {},
                el('td', {}, badgeLabel(r.badge)),
                el('td', { className: 'num' }, r.max ? String(r.max) : 'Ninguno completo'),
                el('td', { className: 'num' }, el('input', {
                    type: 'number', min: '0', max: String(r.max), value: String(r.want), disabled: !r.max, 'aria-label': `Juegos de ${r.badge.name}`,
                    onchange: (e) => {
                        r.want = Math.max(0, Math.min(r.max, parseInt(e.target.value, 10) || 0));
                        e.target.value = String(r.want);
                        refresh();
                    },
                }))));
            return [
                el('div', { className: 'bar' }, search),
                el('div', { className: 'bar' }, list),
                el('div', { className: 'scroll' }, el('table', {},
                    el('thead', {}, el('tr', {}, ['Insignia', 'Juegos intercambiables', 'Juegos que regalar'].map((h, i) => el('th', { className: i ? 'num' : '' }, h)))),
                    el('tbody', {}, body))),
                el('div', { className: 'bar end' }, summary, el('span', { className: 'push' }), el('button', { onclick: () => close(null) }, 'Cancelar'), accept),
            ];
        });
    }

    const CARDS_PER_OFFER = 100;

    // Proceso completo. Devuelve los regalos enviados, o null si no se envió nada.
    async function giftCards(badges) {
        const ready = await runJob('Preparar regalo', async (job) => {
            const people = await getFriends();
            if (!people.length) throw new Error('no he podido leer tu lista de amigos, o está vacía');
            const options = await loadGiftOptions(job, badges);
            if (!options.some((o) => o.max)) throw new Error('no hay ningún juego completo de cromos que se pueda intercambiar (los recién comprados tardan unos días, y los de ofertas ya enviadas desde esta página no se repiten)');
            return { people, options };
        });
        if (!ready) return null;
        const choice = await giftDialog(ready.options, ready.people);
        if (!choice) return null;
        const { friend, gifts } = choice;

        const partner = await runJob('Comprobar destinatario', () => checkTradePartner(friend));
        if (!partner) return null;
        // Todo lo que convenga mirar antes de regalar, en un solo aviso.
        const gifted = store.get(`gifted.${account}`, {});
        const before = gifted[friend.id];
        const notes = [];
        if (friend.twins.length) notes.push(`Cuidado: tienes otro amigo con un nombre casi igual (${friend.twins.map((x) => `${x.name}, ${x.id}`).join('; ')}). Suplantar a un amigo es una estafa habitual.`);
        if (!before) notes.push('Es la primera vez que regalas a esta cuenta desde aquí.');
        else if (before.name !== friend.name) notes.push(`La última vez esta cuenta se llamaba «${before.name}».`);
        if (partner.hold) notes.push(`Steam retendrá los cromos ${plural(partner.hold, 'día', 'días')}, porque tu cuenta no tiene el autenticador móvil activo o es reciente.`);
        if (partner.hold === null) notes.push('No he podido comprobar si Steam retendrá los cromos.');
        if (notes.length) {
            const ok = await confirmList('Comprueba el destinatario', el('div', { className: 'notes' },
                el('div', {}, `${friend.name} · SteamID ${friend.id} · `, el('a', { href: `${STEAM}/profiles/${friend.id}`, target: '_blank', rel: 'noopener' }, 'Ver perfil')),
                notes.map((n) => el('div', {}, n))), ['Insignia', 'Juegos'], gifts.map((g) => [badgeLabel(g.badge), g.sets]), 'Es correcto, enviar');
            if (!ok) return null;
        }

        // Varias insignias pequeñas comparten oferta, para no tener que confirmar una por una en el móvil.
        const offers = [];
        for (const g of gifts) {
            const open = offers[offers.length - 1];
            if (open && open.items.length + g.items.length <= CARDS_PER_OFFER) {
                open.items.push(...g.items);
                open.gifts.push(g);
            } else offers.push({ items: [...g.items], gifts: [g] });
        }
        for (const o of offers) o.name = `Oferta para ${friend.name}`;

        let mobile = 0;
        const result = await runJob('Regalar cromos', (job) => runActions(job, offers, 'Enviando ofertas', async (o) => {
            const names = o.gifts.map((g) => badgeLabel(g.badge)).join(', ');
            const r = await sendGift(friend, o.items, `Cromos para fabricar: ${names}`);
            if (r.needs_mobile_confirmation) mobile++;
            if (r.needs_email_confirmation) log('Steam te ha enviado un correo para confirmar la oferta.', 'warn');
            return `Oferta creada para ${friend.name}: ${plural(o.items.length, 'cromo', 'cromos')} de ${names}`;
        }), { critical: true });
        if (mobile) log(`${plural(mobile, 'oferta pendiente', 'ofertas pendientes')} de confirmar en la app móvil de Steam. Después, ${friend.name} tiene que aceptar.`, 'warn');
        if (!result) return null;
        const sent = [...result.done, ...result.unsure];
        for (const o of sent) for (const it of o.items) offered.add(it.id);
        if (result.done.length) store.set(`gifted.${account}`, { ...gifted, [friend.id]: { name: friend.name, t: Date.now() } });
        return sent.length ? sent.flatMap((o) => o.gifts) : null;
    }

    // ---- Pestaña Insignias ----

    const badgeView = {
        badges: null,

        build() {
            this.body = el('tbody', {});
            this.table = el('table', { hidden: true }, el('thead', {}, el('tr', {},
                el('th', {}, 'Juego'), el('th', { className: 'num' }, 'Nivel actual'), el('th', { className: 'num' }, 'Juegos de cromos'),
                el('th', { className: 'num' }, 'Niveles que subir'), el('th', {}))), this.body);
            this.message = el('div', { className: 'empty' }, 'Pulsa «Buscar insignias» para ver todas las que puedes fabricar.');
            this.info = el('span', { className: 'muted' });
            this.all = el('button', { className: 'primary', disabled: true, onclick: () => exclusive(() => this.craftAll()) }, 'Fabricar todas');
            this.giftAll = el('button', { disabled: true, onclick: () => exclusive(() => this.gift(this.badges)) }, 'Regalar cromos…');
            return el('div', { className: 'view' },
                el('div', { className: 'bar' }, el('button', { onclick: () => this.scan() }, 'Buscar insignias'), this.info, el('span', { className: 'push' }), this.giftAll, this.all),
                el('div', { className: 'scroll' }, this.message, this.table));
        },

        async scan() {
            const found = await runJob('Buscar insignias', scanBadges);
            if (!found) return;
            this.badges = found.map((b) => ({ ...b, want: b.max }));
            this.render();
        },

        render() {
            const list = this.badges || [];
            this.table.hidden = !list.length;
            this.message.textContent = list.length ? '' : 'No tienes insignias listas para fabricar.';
            this.body.replaceChildren(...list.map((b) => el('tr', {},
                el('td', {}, badgeLabel(b)),
                el('td', { className: 'num' }, String(b.level)),
                el('td', { className: 'num' }, String(b.sets)),
                el('td', { className: 'num' }, el('input', {
                    type: 'number', min: '0', max: String(b.max), value: String(b.want), 'aria-label': `Niveles para ${b.name}`,
                    onchange: (e) => {
                        b.want = Math.max(0, Math.min(b.max, parseInt(e.target.value, 10) || 0));
                        e.target.value = String(b.want);
                        this.update();
                    },
                })),
                el('td', { className: 'num' }, el('button', { onclick: () => exclusive(() => this.craft([b])) }, 'Fabricar'), ' ', el('button', { onclick: () => exclusive(() => this.gift([b])) }, 'Regalar…')))));
            this.update();
        },

        update() {
            const list = (this.badges || []).filter((b) => b.want > 0);
            const levels = list.reduce((n, b) => n + b.want, 0);
            this.info.textContent = levels ? `${plural(list.length, 'insignia', 'insignias')} · ${plural(levels, 'nivel', 'niveles')} · +${levels * 100} EXP` : '';
            this.all.textContent = `Fabricar todas (${list.length})`;
            this.all.disabled = !list.length;
            this.giftAll.disabled = !(this.badges || []).length;
        },

        async gift(badges) {
            const sent = await giftCards(badges);
            for (const { badge: b, sets } of sent || []) {
                b.sets = Math.max(0, b.sets - sets);
                b.max = craftableLevels(b);
                b.want = Math.min(b.want, b.max);
            }
            if (!sent) return;
            this.badges = this.badges.filter((b) => b.max > 0);
            this.render();
        },

        async craftAll() {
            const list = this.badges.filter((b) => b.want > 0);
            const levels = list.reduce((n, b) => n + b.want, 0);
            const ok = await confirmList('Fabricar insignias',
                `Se gastarán los cromos de ${plural(levels, 'juego completo', 'juegos completos')} y ganarás ${levels * 100} EXP. No se puede deshacer.`,
                ['Insignia', 'Nivel actual', 'Nivel final'], list.map((b) => [badgeLabel(b), b.level, b.level + b.want]), `Fabricar ${list.length}`);
            if (ok) await this.craft(list);
        },

        async craft(list) {
            // Se fija la cantidad ahora: cambiar la tabla con la tarea en marcha no debe alterar lo confirmado.
            const plan = list.filter((b) => b.want > 0).map((b) => ({ name: badgeLabel(b), badge: b, levels: b.want }));
            const result = await runJob('Fabricar insignias', (job) => runActions(job, plan, 'Fabricando', (p) => craftBadge(p.badge, p.levels)), { critical: true });
            if (!result) return;
            for (const { badge: b, levels } of result.done) {
                b.level += levels;
                b.sets -= levels;
                b.max = Math.max(0, b.max - levels);
                b.want = b.max;
            }
            // Las dudosas salen de la lista: hay que volver a buscar para ver cómo quedaron.
            for (const { badge: b } of result.unsure) b.max = 0;
            this.badges = this.badges.filter((b) => b.max > 0);
            this.render();
        },
    };

    // ---- Pestaña Valor ----

    // Última venta a menos de la mitad o a más del triple de lo habitual.
    const isOdd = (p, floor) => Boolean(p && p.l && p.u) && Math.abs(p.l - p.u) >= 5 * floor && (p.l * 2 < p.u || p.l > p.u * 3);

    const valueView = {
        rows: [],

        build() {
            this.total = el('span', { className: 'total' }, '–');
            this.note = el('span', { className: 'muted' });
            this.fresh = el('input', { type: 'checkbox' });
            this.body = el('tbody', {});
            this.table = el('table', { hidden: true }, el('thead', {}, el('tr', {}, ['Inventario', 'Objetos', 'Vendibles', 'Con precio', 'Valor', 'Neto tras comisiones'].map((h, i) => el('th', { className: i ? 'num' : '' }, h)))), this.body);
            this.message = el('div', { className: 'empty' }, 'Suma el último precio al que se vendió cada objeto en el mercado. Steam limita las consultas a una por segundo, más o menos; los precios se guardan 24 horas, así que la segunda vez es casi inmediato.');
            return el('div', { className: 'view' },
                el('div', { className: 'bar' }, el('button', { className: 'primary', onclick: () => this.run() }, 'Calcular valor total'),
                    el('label', {}, this.fresh, ' Ignorar precios guardados'), el('span', { className: 'push' }), this.note, this.total),
                el('div', { className: 'scroll' }, this.message, this.table));
        },

        run() {
            const ttl = this.fresh.checked ? 0 : PRICE_TTL_VALUE;
            return runJob('Calcular valor', async (job) => {
                const s = await getSession();
                this.session = s;
                this.rows = [];
                this.message.textContent = '';
                this.table.hidden = false;
                for (const inv of s.inventories) {
                    try {
                        this.rows.push({ inv, items: await loadInventory(job, inv), fees: { steam: 0.05, publisher: 0.1 } });
                    } catch (e) {
                        if (e instanceof Cancelled) throw e;
                        log(e.message, 'err');
                        this.rows.push({ inv, items: null });
                    }
                    this.render();
                }
                for (const r of this.rows) if (r.items && r.items.some((it) => it.marketable)) r.fees = await getFees(r.inv.appid);
                const all = [];
                for (const r of this.rows) all.push(...(r.items || []));
                await ensurePrices(job, all, ttl, () => this.render());
                log(`Valor total del inventario: ${this.total.textContent}`, 'ok');
                const odd = [...groupBy(all.filter((it) => it.marketable && isOdd(cachedPrice(it), s.wallet.floor)), (it) => it.hash).values()].map(([it]) => it);
                if (odd.length) log(`Última venta muy distinta de lo habitual, puede falsear el total: ${odd.slice(0, 10).map((it) => it.name).join(', ')}${odd.length > 10 ? ` y ${odd.length - 10} más` : ''}.`, 'warn');
            });
        },

        render() {
            const { wallet } = this.session;
            let total = 0;
            let missing = 0;
            let failed = 0;
            let currency = this.session.currency || 3;
            const lines = this.rows.map((r) => {
                const label = `${r.inv.name} · ${r.inv.context}`;
                if (!r.items) {
                    failed++;
                    return { value: -1, cells: [label, r.inv.count, '–', '–', 'No disponible', '–'] };
                }
                const units = (list) => list.reduce((n, it) => n + it.amount, 0);
                const sellable = r.items.filter((it) => it.marketable);
                const priced = sellable.filter((it) => priceValue(cachedPrice(it)));
                let value = 0;
                let net = 0;
                for (const it of priced) {
                    const p = cachedPrice(it);
                    currency = p.c;
                    value += priceValue(p) * it.amount;
                    net += sellerGets(priceValue(p), r.fees, wallet) * it.amount;
                }
                total += value;
                missing += sellable.length - priced.length;
                return { value, net, cells: [label, units(r.items), units(sellable), units(priced)] };
            });
            lines.sort((a, b) => b.value - a.value);
            this.body.replaceChildren(...lines.map((l) => {
                const cells = l.value < 0 ? l.cells : [...l.cells, formatMoney(l.value, currency), formatMoney(l.net, currency)];
                return el('tr', {}, cells.map((c, i) => el('td', { className: i ? 'num' : '' }, String(c))));
            }));
            this.total.textContent = formatMoney(total, currency);
            const notes = [];
            if (missing) notes.push(`${plural(missing, 'objeto', 'objetos')} sin ventas conocidas`);
            if (failed) notes.push(`${plural(failed, 'inventario', 'inventarios')} sin cargar`);
            this.note.textContent = notes.length ? `Falta por sumar: ${notes.join(' y ')}` : '';
        },
    };

    views.inventory = inventoryView.build();
    views.badges = badgeView.build();
    views.value = valueView.build();
    for (const [k, label] of [['inventory', 'Inventario'], ['badges', 'Insignias'], ['value', 'Valor total']]) {
        tabButtons[k] = el('button', { role: 'tab', onclick: () => ui.show(k) }, label);
    }
    const panel = el('div', { className: 'panel', hidden: true },
        el('div', { className: 'tabs', role: 'tablist' }, el('strong', {}, 'Steam Inventory Toolbox'), Object.values(tabButtons),
            accountLabel, el('button', { onclick: () => ui.close() }, 'Cerrar')),
        Object.values(views),
        el('div', { className: 'foot' }, jobRow, logBox));
    const root = el('div', { className: 'root' }, launch, panel);
    // Los atajos de teclado de Steam no deben dispararse al escribir en el panel.
    for (const type of ['keydown', 'keypress', 'keyup']) root.addEventListener(type, (e) => e.stopPropagation());
    shadow.append(el('style', {}, CSS), root);
    document.body.append(host);
    inventoryView.update();

    // ---- Selección múltiple sobre la propia página del inventario de Steam ----

    // Trabaja con los objetos que ya tiene cargados Steam: así valen sus pestañas, páginas y filtros.
    // Clic normal: lo de siempre en Steam. Ctrl+clic, Mayús+clic o el modo de selección: marcar objetos.
    const nativeView = {
        bar: null,
        multi: Boolean(store.get('multi', false)),
        selected: new Set(), // objetos de Steam (assets), no copias
        items: new WeakMap(), // asset → objeto del script
        stale: new WeakSet(), // inventarios con objetos ya vendidos, convertidos o abiertos
        anchor: null,
        signature: '',

        start() {
            const grid = document.getElementById('inventories');
            const owner = window.UserYou; // en el perfil de otra persona, «UserYou» es esa persona
            if (!grid || !account || !owner || typeof owner.GetSteamId !== 'function' || String(owner.GetSteamId()) !== account) return;
            this.multiButton = el('button', { title: 'Con esto activado, un clic marca el objeto en vez de abrir su ficha', onclick: () => this.setMulti(!this.multi) }, 'Selección múltiple');
            this.allButton = el('button', { onclick: () => this.pick(false) });
            this.noneButton = el('button', { onclick: () => this.clear() }, 'Quitar selección');
            this.info = el('span', { className: 'muted' });
            this.sellButton = el('button', { className: 'primary', onclick: () => this.act(sellItems) });
            this.gemButton = el('button', { onclick: () => this.act(grindItems) });
            this.openButton = el('button', { onclick: () => this.act(unpackItems) });
            this.priceButton = el('button', { title: 'Última venta conocida de lo seleccionado o, si no hay nada, de la página que estás viendo', onclick: () => this.price() });
            this.refreshButton = el('button', { hidden: true, onclick: () => this.refresh() }, 'Actualizar inventario');
            this.jobText = el('span', {});
            this.jobBar = el('progress', { max: 1, value: 0 });
            this.stopButton = newStopButton();
            this.jobRow = el('div', { className: 'job', hidden: true }, this.jobText, this.jobBar, this.stopButton);
            this.last = el('span', { role: 'status' });
            this.lastRow = el('div', { className: 'bar', hidden: true }, this.last, el('button', { className: 'push', onclick: () => ui.open('value') }, 'Ver registro'));
            const box = el('div', { className: 'root native' },
                el('div', { className: 'bar' }, this.multiButton, this.allButton,
                    el('button', { title: 'Marca las copias repetidas y deja una de cada', onclick: () => this.pick(true) }, 'Seleccionar repetidos'), this.noneButton, this.info),
                el('div', { className: 'bar' }, this.sellButton, this.gemButton, this.openButton, this.priceButton, this.refreshButton),
                this.jobRow, this.lastRow);
            for (const type of ['keydown', 'keypress', 'keyup']) box.addEventListener(type, (e) => e.stopPropagation());

            this.bar = el('div', { id: 'sit-bar', style: 'display:none;clear:both' });
            this.bar.attachShadow({ mode: 'open' }).append(el('style', {}, CSS), box);
            document.head.append(el('style', {}, `
                #inventories { user-select: none; }
                #inventories .itemHolder.sit-on::before { content: '✓'; position: absolute; inset: 0; z-index: 3; box-sizing: border-box; pointer-events: none;
                    border: 3px solid #66c0f4; background: #1a73c755; color: #fff; font: bold 16px/20px Arial, sans-serif; padding-left: 4px; text-align: left; text-shadow: 0 0 3px #000, 0 0 3px #000; }
                #inventories .itemHolder[data-sit-price]::after { content: attr(data-sit-price); position: absolute; left: 3px; right: 3px; bottom: 3px; z-index: 3; pointer-events: none;
                    background: #000b; color: #a3cf06; font: 11px/16px Arial, sans-serif; text-align: center; }
            `));
            (document.getElementById('inventory_load_error_ctn') || document.getElementById('active_inventory_page') || grid).before(this.bar);
            // En fase de captura, para adelantarse al clic con el que Steam abre la ficha.
            grid.addEventListener('click', (e) => this.click(e), true);
            this.setMulti(this.multi);
            // Steam no avisa al cambiar de juego, de página o de filtro: se comprueba cada poco si algo ha cambiado.
            setInterval(() => this.sync(), 400);
        },

        // Inventarios en pantalla: uno, o varios si se ven «todos los objetos» de un juego. Vacío si no son de esta cuenta.
        parts() {
            const inv = window.g_ActiveInventory;
            if (!inv || String(inv.m_steamid) !== account) return [];
            const children = inv.m_rgChildInventories;
            return (children ? Object.keys(children).map((k) => children[k]) : [inv]).filter((p) => p && p.m_rgItemElements && p.m_rgAssets);
        },

        usable: (a) => Boolean(a && a.assetid && !a.is_currency && !a.consumed_item && a.description && a.homeElement),

        // Todo lo que Steam lleva cargado, en su orden.
        loaded(parts = this.parts()) {
            const out = [];
            for (const p of parts) {
                for (const holder of p.m_rgItemElements) {
                    const a = holder && holder[0] && holder[0].rgItem;
                    if (this.usable(a)) out.push(a);
                }
            }
            return out;
        },

        item(a) {
            if (!this.items.has(a)) this.items.set(a, toItem(a, a.description));
            return this.items.get(a);
        },

        // El filtro de Steam (texto y etiquetas), evaluado con su propia función.
        filter() {
            const f = window.Filter;
            if (!f || typeof f.MatchItem !== 'function' || !f.elFilter) throw new Error('no reconozco los filtros de esta página; puede que Steam la haya cambiado');
            const text = f.elFilter.value.trim();
            const terms = text ? text.split(' ').map((t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')) : false;
            const tags = Object.keys(f.rgCurrentTags || {}).length ? f.rgCurrentTags : null;
            return { active: Boolean(terms || tags), key: `${text}|${JSON.stringify(tags)}`, match: (a) => Boolean(f.MatchItem({ rgItem: a }, terms, tags)) };
        },

        // Objetos en el orden en que se ven, sin los que oculta el filtro. page: solo la página abierta.
        onScreen(page = false) {
            const inv = window.g_ActiveInventory;
            const { match } = this.filter();
            const out = [];
            for (const p of page ? [inv.m_rgPages[inv.m_iCurrentPage]] : inv.m_rgPages) {
                if (p) for (const holder of p.GetElement()[0].children) if (this.usable(holder.rgItem) && match(holder.rgItem)) out.push(holder.rgItem);
            }
            return out;
        },

        mark(a, on) {
            this.selected[on ? 'add' : 'delete'](a);
            a.homeElement.classList.toggle('sit-on', on);
        },

        setMulti(on) {
            this.multi = on;
            store.set('multi', on);
            this.multiButton.setAttribute('aria-pressed', String(on));
            this.sync(true);
        },

        clear() {
            for (const a of [...this.selected]) this.mark(a, false);
            this.anchor = null;
            this.sync(true);
        },

        click(e) {
            const holder = e.target.closest('.itemHolder');
            const a = holder && holder.rgItem;
            if (!(this.multi || e.ctrlKey || e.metaKey || e.shiftKey) || !this.usable(a) || !this.parts().length) return;
            e.preventDefault();
            e.stopPropagation();
            const on = !this.selected.has(a);
            let range = [a];
            if (e.shiftKey && this.anchor) {
                const list = this.onScreen();
                const from = list.indexOf(this.anchor);
                const to = list.indexOf(a);
                if (from >= 0 && to >= 0) range = list.slice(Math.min(from, to), Math.max(from, to) + 1);
            }
            for (const x of range) this.mark(x, on);
            this.anchor = a;
            this.sync(true);
        },

        // Steam carga el inventario por partes; para abarcarlo todo hay que pedirle el resto.
        async loadAll() {
            const inv = window.g_ActiveInventory;
            const pending = this.parts().filter((p) => p.GetCountTotalItems() > 0 && !p.BIsFullyLoaded());
            if (!pending.length) return true;
            const ok = await runJob('Cargar inventario', async (job) => {
                for (const p of pending) {
                    let state = '';
                    p.LoadUntilConditionMet(() => p.BIsFullyLoaded()).then(() => { state = 'ok'; }, () => { state = 'fail'; });
                    while (!state) {
                        job.progress(p.m_iNextEmptyItemElement, p.GetCountTotalItems(), 'Cargando el resto del inventario…');
                        await pause(150);
                    }
                    if (state === 'fail') throw new Error('Steam no ha devuelto el inventario completo; prueba dentro de un rato');
                }
                return true;
            });
            return Boolean(ok) && window.g_ActiveInventory === inv;
        },

        // Marca todo lo que cumple el filtro (o solo los repetidos). Lo marcado que el filtro oculta no se toca.
        pick(onlyDuplicates) {
            return exclusive(async () => {
                if (!await this.loadAll()) return;
                const shown = this.loaded().filter(this.filter().match);
                const keep = new Set((onlyDuplicates ? duplicates(shown.map((a) => this.item(a))) : shown.map((a) => this.item(a))));
                for (const a of shown) this.mark(a, keep.has(this.item(a)));
                this.anchor = null;
                if (onlyDuplicates && !keep.size) log('No hay objetos repetidos.');
                this.sync(true);
            });
        },

        price() {
            const list = (this.selected.size ? [...this.selected] : this.onScreen(true)).map((a) => this.item(a));
            return runJob('Consultar precios', (job) => ensurePrices(job, list, PRICE_TTL_VALUE, () => this.sync(true)));
        },

        act(action) {
            return exclusive(async () => {
                this.sync(true);
                const assets = new Map([...this.selected].map((a) => [this.item(a), a]));
                const parts = this.parts();
                const result = await action([...assets.keys()], () => this.sync(true));
                if (!result) return;
                // Igual que hace Steam tras una venta: lo ya hecho (y lo dudoso) queda atenuado hasta actualizar.
                for (const it of [...result.done, ...result.unsure]) {
                    const a = assets.get(it);
                    this.mark(a, false);
                    a.consumed_item = true;
                    a.homeElement.classList.add('consumed_item');
                    for (const p of parts) if (p.m_rgAssets[a.assetid] === a) this.stale.add(p);
                }
                this.sync(true);
            });
        },

        refresh() {
            return exclusive(async () => {
                for (const p of this.parts().filter((x) => this.stale.has(x))) window.UserYou.ReloadInventory(p.m_appid, p.m_contextid);
                this.sync(true);
                // Steam conserva el texto del filtro, pero no lo aplica al inventario recién cargado.
                if (this.filter().active && await this.loadAll()) window.Filter.ReApplyFilter();
            });
        },

        // Adapta marcas, precios y botones a lo que Steam tenga ahora en pantalla.
        sync(force = false) {
            if (!this.bar) return;
            const parts = this.parts();
            this.bar.style.display = parts.length ? 'block' : 'none';
            // Se suelta lo que ya no está en pantalla: otro juego, o el mismo inventario recargado por Steam.
            for (const a of [...this.selected]) {
                if (!this.usable(a) || !parts.some((p) => p.m_rgAssets[a.assetid] === a)) this.mark(a, false);
            }
            if (!parts.length) return;
            let filter;
            try {
                filter = this.filter();
            } catch {
                filter = { active: false, key: '?', match: () => true };
            }
            const signature = `${parts.map((p) => `${p.m_appid}_${p.m_contextid}_${p.m_iNextEmptyItemElement}`).join()}|${this.selected.size}|${filter.key}`;
            if (!force && signature === this.signature) return;
            this.signature = signature;

            const texts = new Map();
            for (const a of this.loaded(parts)) {
                const it = this.item(a);
                const p = it.marketable && cachedPrice(it);
                if (!priceValue(p)) continue;
                if (!texts.has(p)) texts.set(p, formatMoney(p.l, p.c));
                if (a.homeElement.dataset.sitPrice !== texts.get(p)) a.homeElement.dataset.sitPrice = texts.get(p);
            }

            const chosen = [...this.selected];
            const value = actionButtons(this, chosen.map((a) => this.item(a)));
            const hidden = chosen.filter((a) => !filter.match(a)).length;
            this.allButton.textContent = filter.active ? 'Seleccionar todo lo filtrado' : 'Seleccionar todo';
            this.noneButton.disabled = !chosen.length;
            this.priceButton.textContent = chosen.length ? 'Ver precios de la selección' : 'Ver precios de esta página';
            this.refreshButton.hidden = !parts.some((p) => this.stale.has(p));
            this.info.textContent = !chosen.length && !this.multi ? 'También con Ctrl+clic y Mayús+clic'
                : `${plural(chosen.length, 'seleccionado', 'seleccionados')}${hidden ? ` (${hidden} fuera del filtro)` : ''}${value ? ` · ${value}` : ''}`;
        },

        progress(job, text, done, total) {
            if (!this.bar) return;
            this.jobRow.hidden = !job;
            if (!job) return;
            this.stopButton.disabled = job.stop;
            this.jobText.textContent = text;
            this.jobBar.max = total;
            this.jobBar.value = done;
        },

        note(message, kind) {
            if (!this.bar) return;
            this.lastRow.hidden = false;
            this.last.className = kind || '';
            this.last.textContent = clean(message);
        },
    };

    // ---- Botones dentro de la propia página de insignias ----

    function decorateBadgesPage() {
        const ready = readyBadges(document);
        if (!ready.length) return;
        const style = 'position:relative;z-index:5;margin:4px 0 4px 8px;padding:6px 12px;border:0;border-radius:3px;background:#1a73c7;color:#fff;cursor:pointer;font-size:13px';

        for (const ref of ready) {
            const button = el('button', { type: 'button', className: 'sit-craft', style }, 'Fabricar aquí');
            button.addEventListener('click', async (e) => {
                // La fila entera es un enlace a la ficha de la insignia.
                e.preventDefault();
                e.stopPropagation();
                button.disabled = true;
                button.textContent = 'Fabricando…';
                let crafted = 0;
                await runJob(`Fabricar ${ref.name}`, async (job) => {
                    const badge = await loadBadge(ref);
                    if (!badge.max) throw new Error('no quedan cromos suficientes');
                    const { done } = await runActions(job, [{ name: badgeLabel(badge) }], 'Fabricando', () => craftBadge(badge, badge.max));
                    if (done.length) crafted = badge.max;
                }, { critical: true });
                button.textContent = crafted ? `Hecho: +${plural(crafted, 'nivel', 'niveles')}` : 'No se pudo (ver Toolbox)';
                button.style.background = crafted ? '#4c6b22' : '#a33a2b';
            });
            const gift = el('button', { type: 'button', className: 'sit-gift', style: style.replace('#1a73c7', '#3d4450') }, 'Regalar cromos…');
            gift.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                gift.disabled = true;
                gift.textContent = 'Preparando…';
                const errorsBefore = errorCount;
                const badge = await runJob(`Comprobar ${ref.name}`, () => loadBadge(ref));
                const sent = badge && await exclusive(() => giftCards([badge]));
                gift.disabled = false;
                gift.textContent = errorCount > errorsBefore ? 'No se pudo (ver Toolbox)' : sent ? 'Oferta creada (ver Toolbox)' : 'Regalar cromos…';
            });
            ref.button.after(button, gift);
        }

        const sheet = document.querySelector('.badges_sheet');
        if (sheet) {
            sheet.before(el('button', {
                type: 'button', className: 'sit-craft-all', style,
                onclick: () => {
                    ui.open('badges');
                    badgeView.scan();
                },
            }, 'Fabricar todas las insignias…'));
        }
    }

    if (/\/badges\/?$/.test(location.pathname)) decorateBadgesPage();
    if (/\/inventory\/?$/.test(location.pathname)) nativeView.start();

    // #endregion
})();
