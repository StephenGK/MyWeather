/****************************************************************************
 *
 * NOAA radar playback and NWS warning overlays for the dashboard.
 *
 ****************************************************************************/

(function (app) {
    const FRAME_INTERVAL_MS = 15 * 60 * 1000;
    const PLAYBACK_STEP_MS = 500;
    const NOW_PAUSE_MS = 1500;
    const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
    const RADAR_WMS_URL =
        'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows';
    const RADAR_CAPABILITIES_URL =
        `${RADAR_WMS_URL}?service=WMS&version=1.3.0&request=GetCapabilities`;
    const RADAR_STYLES_URL =
        `${RADAR_WMS_URL}?service=WMS&version=1.1.1&request=GetStyles&layers=conus_bref_qcd`;
    const NWS_ALERTS_URL = 'https://api.weather.gov/alerts/active';
    const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
    const WARNING_COLORS = {
        'Tornado Warning': '#FF0000',
        'Severe Thunderstorm Warning': '#FFA500',
        'Flash Flood Warning': '#8B0000',
        'Special Marine Warning': '#00FFFF'
    };
    const FORECAST_GRID_SIZE = 12;
    const FORECAST_MOVE_DEBOUNCE_MS = 350;

    /**
     * Maps NOAA's 15-minute radar timeline and current NWS warning polygons.
     * @class
     */
    class RadarController {
        /**
         * @param {object} dependencies Radar dependencies.
         * @param {() => object|null} dependencies.getSelectedLocation Active location accessor.
         */
        constructor({ getSelectedLocation }) {
            this.getSelectedLocation = getSelectedLocation;
            this.map = null;
            this.locationMarker = null;
            this.frames = [];
            this.pendingLayerWaits = new Set();
            this.warningsLayer = null;
            this.playbackTimer = null;
            this.refreshTimer = null;
            this.viewportRefreshTimer = null;
            this.abortController = null;
            this.viewportAbortController = null;
            this.sessionId = 0;
            this.windowBase = null;
            this.frameIndex = 0;
            this.playing = false;
            this.refreshingSessionId = null;
            this.statusMessage = '';
            this.radarVisible = true;
            this.warningsVisible = true;
            this.colorRamp = [];
            this.bindControls();
        }

        /** Wires persistent controls once; map layers are created on panel open. */
        bindControls() {
            document.getElementById('radar-play-toggle').addEventListener(
                'click',
                () => this.setPlaying(!this.playing)
            );
            document.getElementById('radar-timeline').addEventListener(
                'input',
                event => {
                    this.setPlaying(false);
                    this.showFrame(Number(event.currentTarget.value));
                }
            );
            document.getElementById('radar-loop-toggle').addEventListener(
                'change',
                event => {
                    this.radarVisible = event.currentTarget.checked;
                    this.applyFrameVisibility();
                }
            );
            document.getElementById('radar-warnings-toggle').addEventListener(
                'change',
                event => {
                    this.warningsVisible = event.currentTarget.checked;
                    this.applyWarningsVisibility();
                }
            );
        }

        /** Starts the map, preloads the timeline, and schedules background updates. */
        start() {
            if (!window.L) {
                this.setStatus('The Leaflet map library could not be loaded.');
                return;
            }

            this.clearPlayback();
            if (this.refreshTimer !== null) {
                window.clearInterval(this.refreshTimer);
                this.refreshTimer = null;
            }
            if (this.abortController) {
                this.abortController.abort();
                this.abortController = null;
            }
            if (this.viewportAbortController) {
                this.viewportAbortController.abort();
                this.viewportAbortController = null;
            }
            if (this.viewportRefreshTimer !== null) {
                window.clearTimeout(this.viewportRefreshTimer);
                this.viewportRefreshTimer = null;
            }
            this.refreshingSessionId = null;
            this.sessionId++;
            const sessionId = this.sessionId;
            this.initializeMap();
            this.clearLayers();
            this.frameIndex = 0;
            this.setPlayingState(true);
            this.setLoading(true);
            this.setStatus('Loading observed NOAA radar for the past two hours...');
            requestAnimationFrame(() => this.map.invalidateSize());

            this.refreshData(sessionId, true);
            this.refreshTimer = window.setInterval(
                () => this.refreshData(sessionId, false),
                REFRESH_INTERVAL_MS
            );
        }

        /** Stops playback and refresh polling, removing timed layers for cleanup. */
        stop() {
            this.sessionId++;
            this.clearPlayback();
            if (this.refreshTimer !== null) {
                window.clearInterval(this.refreshTimer);
                this.refreshTimer = null;
            }
            if (this.abortController) {
                this.abortController.abort();
                this.abortController = null;
            }
            if (this.viewportAbortController) {
                this.viewportAbortController.abort();
                this.viewportAbortController = null;
            }
            if (this.viewportRefreshTimer !== null) {
                window.clearTimeout(this.viewportRefreshTimer);
                this.viewportRefreshTimer = null;
            }
            this.refreshingSessionId = null;
            this.clearLayers();
            this.setLoading(false);
            this.setPlayingState(false);
        }

        /** Initializes the Leaflet map and the two requested overlay panes. */
        initializeMap() {
            const location = this.getSelectedLocation();
            const hasLocation = Number.isFinite(location?.latitude)
                && Number.isFinite(location?.longitude);
            const center = hasLocation
                ? [location.latitude, location.longitude]
                : [39, -98];
            const zoom = hasLocation ? 7 : 4;

            if (this.map) {
                this.map.setView(center, zoom);
                if (hasLocation && this.locationMarker) {
                    this.locationMarker.setLatLng(center);
                } else if (hasLocation) {
                    this.locationMarker = L.circleMarker(center, {
                        radius: 5,
                        color: '#0f172a',
                        weight: 2,
                        fillColor: '#ffffff',
                        fillOpacity: 1
                    }).addTo(this.map);
                } else if (this.locationMarker) {
                    this.map.removeLayer(this.locationMarker);
                    this.locationMarker = null;
                }
                return;
            }

            this.map = L.map('radar-map', { zoomControl: true }).setView(center, zoom);
            this.map.createPane('radarPane');
            this.map.getPane('radarPane').style.zIndex = '400';
            this.map.createPane('warningsPane');
            this.map.getPane('warningsPane').style.zIndex = '450';
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
            }).addTo(this.map);

            if (hasLocation) {
                this.locationMarker = L.circleMarker(center, {
                    radius: 5,
                    color: '#0f172a',
                    weight: 2,
                    fillColor: '#ffffff',
                    fillOpacity: 1
                }).addTo(this.map);
            }

            L.DomEvent.disableClickPropagation(
                document.getElementById('radar-controls')
            );
        }

        /** Fetches observed radar timestamps and current warning polygons. */
        async refreshData(sessionId, initial) {
            if (this.refreshingSessionId === sessionId || sessionId !== this.sessionId) return;
            this.refreshingSessionId = sessionId;
            if (this.viewportAbortController) {
                this.viewportAbortController.abort();
                this.viewportAbortController = null;
            }
            this.abortController = new AbortController();
            const signal = this.abortController.signal;
            const base = Date.now();
            this.setLoading(true);
            try {
                const sourceResults = await Promise.allSettled([
                    this.fetchRadarTimes(signal),
                    this.fetchWarnings(signal)
                ]);
                if (sessionId !== this.sessionId) return;

                const times = sourceResults[0].status === 'fulfilled'
                    ? sourceResults[0].value
                    : [];
                const warningFeatures = sourceResults[1].status === 'fulfilled'
                    ? sourceResults[1].value
                    : null;

                if (warningFeatures !== null) {
                    this.showWarnings(warningFeatures);
                }

                try {
                    await this.installWindow(base, times, sessionId);
                } catch (error) {
                    console.error('Radar layer installation failed.', error);
                    const detail = error instanceof Error ? error.message : String(error);
                    this.setStatus(`Radar layers could not be installed: ${detail}`);
                }

                if (sourceResults[0].status === 'rejected' && sessionId === this.sessionId) {
                    this.setStatus('NOAA radar timestamps could not be refreshed; radar frames may be incomplete.');
                }
                if (sourceResults[1].status === 'rejected' && sessionId === this.sessionId) {
                    this.setStatus('NWS warnings could not be refreshed; showing the last available overlay.');
                }
                if (sessionId === this.sessionId && initial && this.playing) {
                    this.setPlaying(true);
                }
            } finally {
                if (this.refreshingSessionId === sessionId) {
                    this.refreshingSessionId = null;
                }
                if (this.abortController?.signal === signal) {
                    this.abortController = null;
                }
                if (sessionId === this.sessionId) this.setLoading(false);
            }
        }

        /** Reads the time dimension from NOAA NCEP WMS capabilities. */
        async fetchRadarTimes(signal) {
            const response = await fetch(RADAR_CAPABILITIES_URL, { signal });
            if (!response.ok) {
                throw new Error(`Radar capabilities request failed (${response.status}).`);
            }
            const text = await response.text();
            const documentXml = new DOMParser().parseFromString(text, 'application/xml');
            if (documentXml.querySelector('parsererror')) {
                throw new Error('NOAA returned invalid WMS capabilities XML.');
            }
            const dimensions = [...documentXml.getElementsByTagNameNS('*', 'Dimension')];
            const timeDimension = dimensions.find(dimension =>
                dimension.getAttribute('name')?.toLowerCase() === 'time'
            );
            return timeDimension
                ? timeDimension.textContent.split(',').map(value => value.trim())
                    .filter(value => Number.isFinite(Date.parse(value)))
                : [];
        }

        /** Reads the WMS SLD color map used by NOAA's observed radar style. */
        async fetchColorRamp(signal) {
            const response = await fetch(RADAR_STYLES_URL, { signal });
            if (!response.ok) {
                throw new Error(`Radar style request failed (${response.status}).`);
            }
            const text = await response.text();
            const documentXml = new DOMParser().parseFromString(text, 'application/xml');
            const entries = [...documentXml.getElementsByTagNameNS('*', 'ColorMapEntry')]
                .map(entry => ({
                    quantity: Number(entry.getAttribute('quantity')),
                    color: entry.getAttribute('color'),
                    opacity: Number(entry.getAttribute('opacity') ?? 1)
                }))
                .filter(entry => Number.isFinite(entry.quantity)
                    && /^#[\da-f]{6}$/i.test(entry.color)
                    && Number.isFinite(entry.opacity)
                    && entry.quantity <= 80);
            return entries.length
                ? entries.sort((left, right) => left.quantity - right.quantity)
                : this.defaultColorRamp();
        }

        /** Provides sampled colors from the NOAA NCEP radar style if SLD is unavailable. */
        defaultColorRamp() {
            return [
                { quantity: 6, color: '#599494', opacity: 1 },
                { quantity: 10, color: '#00ECEC', opacity: 1 },
                { quantity: 15, color: '#00ECEC', opacity: 1 },
                { quantity: 20, color: '#01A0F6', opacity: 1 },
                { quantity: 25, color: '#00FF00', opacity: 1 },
                { quantity: 30, color: '#00C800', opacity: 1 },
                { quantity: 35, color: '#009000', opacity: 1 },
                { quantity: 40, color: '#FFFF00', opacity: 1 },
                { quantity: 45, color: '#E7C000', opacity: 1 },
                { quantity: 50, color: '#FF9000', opacity: 1 },
                { quantity: 55, color: '#FF0000', opacity: 1 },
                { quantity: 60, color: '#DC0000', opacity: 1 },
                { quantity: 65, color: '#C00000', opacity: 1 },
                { quantity: 70, color: '#FF00FF', opacity: 1 },
                { quantity: 75, color: '#9955C9', opacity: 1 },
                { quantity: 80, color: '#05EDE0', opacity: 1 }
            ];
        }

        /** Fetches a 12-by-12 Open-Meteo precipitation grid across the current viewport. */
        async fetchForecastGrid(base, signal) {
            const grid = this.makeGridPoints(this.map.getBounds());
            const points = grid.points;
            const params = new URLSearchParams({
                latitude: points.map(point => point.latitude).join(','),
                longitude: points.map(point => point.longitude).join(','),
                minutely_15: 'precipitation,rain,showers,snowfall',
                forecast_minutely_15: '16',
                precipitation_unit: 'mm',
                timezone: 'UTC'
            });
            const response = await fetch(`${OPEN_METEO_URL}?${params}`, { signal });
            if (!response.ok) {
                throw new Error(`Open-Meteo radar forecast request failed (${response.status}).`);
            }
            const result = await response.json();
            const responses = Array.isArray(result) ? result : [result];
            const frames = Array.from({ length: 8 }, () => Array(points.length).fill(null));
            points.forEach((_, index) => {
                const forecast = responses[index];
                const series = forecast?.minutely_15;
                if (!series || !Array.isArray(series.time)
                    || !Array.isArray(series.precipitation)) {
                    return;
                }
                const units = forecast.minutely_15_units || {};
                for (let step = 0; step < 8; step++) {
                    const target = base + (step + 1) * FRAME_INTERVAL_MS;
                    const forecastIndex = this.closestTimeIndex(series.time, target, 8 * 60 * 1000);
                    if (forecastIndex < 0) continue;

                    const amounts = [
                        series.precipitation?.[forecastIndex],
                        series.rain?.[forecastIndex],
                        series.showers?.[forecastIndex],
                        series.snowfall?.[forecastIndex]
                    ].map(value => typeof value === 'number' && Number.isFinite(value) && value >= 0
                        ? value
                        : null);
                    const [precipitation, rain, showers, snowfall] = amounts;
                    const components = [
                        rain === null ? null : this.amountInMillimeters(rain, units.rain || 'mm'),
                        showers === null
                            ? null
                            : this.amountInMillimeters(showers, units.showers || 'mm'),
                        snowfall === null
                            ? null
                            : this.amountInMillimeters(snowfall, units.snowfall || 'cm') / 7
                    ]
                        .filter(value => value !== null);
                    const total = [
                        precipitation === null
                            ? null
                            : this.amountInMillimeters(
                                precipitation,
                                units.precipitation || 'mm'
                            ),
                        components.length ? components.reduce((sum, value) => sum + value, 0) : null
                    ].filter(value => value !== null);
                    frames[step][index] = total.length ? Math.max(...total) : null;
                }
            });
            return { ...grid.bounds, points, frames };
        }

        /** Normalizes Open-Meteo precipitation units to millimeters. */
        amountInMillimeters(value, unit) {
            const normalizedUnit = String(unit).toLowerCase();
            if (normalizedUnit === 'in' || normalizedUnit.startsWith('inch')) {
                return value * 25.4;
            }
            if (normalizedUnit === 'cm' || normalizedUnit.startsWith('centimeter')) {
                return value * 10;
            }
            return value;
        }

        /** Samples cell centers across the current visible map bounds. */
        makeGridPoints(bounds) {
            const south = Math.max(-85, bounds.getSouth());
            const north = Math.min(85, bounds.getNorth());
            const west = bounds.getWest();
            let east = bounds.getEast();
            if (east <= west) east += 360;
            const longitudeStep = (east - west) / FORECAST_GRID_SIZE;
            const mercatorY = latitude => Math.log(
                Math.tan(Math.PI / 4 + latitude * Math.PI / 360)
            );
            const northY = mercatorY(north);
            const southY = mercatorY(south);
            const points = [];
            for (let row = 0; row < FORECAST_GRID_SIZE; row++) {
                const projectedY = northY
                    + (row + 0.5) / FORECAST_GRID_SIZE * (southY - northY);
                const latitude = (2 * Math.atan(Math.exp(projectedY)) - Math.PI / 2)
                    * 180 / Math.PI;
                for (let column = 0; column < FORECAST_GRID_SIZE; column++) {
                    const longitude = west + (column + 0.5) * longitudeStep;
                    points.push({
                        latitude,
                        longitude: ((longitude + 180) % 360 + 360) % 360 - 180,
                        row,
                        column
                    });
                }
            }
            return {
                points,
                bounds: { south, north, west, east }
            };
        }

        /** Builds the nine observed frame layers before swapping them into view. */
        async installWindow(base, radarTimes, sessionId) {
            const oldFrames = this.frames;
            const frames = [];
            const times = radarTimes.map(value => ({ value, time: Date.parse(value) }));

            for (let index = 0; index <= 8; index++) {
                const targetTime = base + (index - 8) * FRAME_INTERVAL_MS;
                const closest = this.closestTimestamp(times, targetTime, 7 * 60 * 1000);
                const layer = closest
                    ? this.createObservedLayer(closest.value)
                    : L.layerGroup([], { pane: 'radarPane' });
                const ready = closest ? this.waitForLayer(layer) : Promise.resolve(false);
                frames.push({
                    offsetMinutes: (index - 8) * 15,
                    timestamp: closest?.value || new Date(targetTime).toISOString(),
                    layer,
                    ready,
                    mode: 'observed',
                    available: Boolean(closest)
                });
            }

            frames.forEach(frame => frame.layer.addTo(this.map));
            const readiness = await Promise.all(frames.map(frame => frame.ready));
            frames.forEach((frame, index) => {
                frame.loaded = frame.available && readiness[index];
            });
            if (sessionId !== this.sessionId) {
                frames.forEach(frame => this.map.removeLayer(frame.layer));
                return;
            }

            const safeIndex = Math.max(0, Math.min(8, this.frameIndex));
            this.frames = frames;
            this.windowBase = base;
            this.frameIndex = safeIndex;
            this.applyFrameVisibility();
            oldFrames.forEach(frame => {
                if (!frames.some(next => next.layer === frame.layer)) {
                    this.map.removeLayer(frame.layer);
                }
            });

            this.setObservedStatus();
        }

        /** Reports observed frame coverage and tile readiness. */
        setObservedStatus() {
            const available = this.frames.filter(frame => frame.available).length;
            const loaded = this.frames.filter(frame => frame.loaded).length;
            if (available === 0) {
                this.setStatus('Observed radar timestamps are unavailable for this period.');
            } else if (loaded === 0) {
                this.setStatus('Observed radar tiles could not be loaded. Check your connection and retry.');
            } else if (loaded < available) {
                this.setStatus(`Loaded ${loaded} of ${available} available observed radar frames.`);
            } else if (available < this.frames.length) {
                this.setStatus(`Loaded ${loaded} observed frames; some timestamps are unavailable.`);
            } else {
                this.setStatus('Showing observed NOAA MRMS radar from two hours ago through now.');
            }
        }

        /** Creates one forecast frame and its interpolated, transparent image overlay. */
        createForecastFrame(index, base, forecast, signal) {
            const values = forecast?.frames[index - 9] ?? null;
            const validSampleCount = values
                ? values.filter(Number.isFinite).length
                : 0;
            const wetCellCount = values
                ? values.filter(value => Number.isFinite(value) && value > 0).length
                : 0;
            const layer = this.createForecastLayer(forecast, values);
            return {
                offsetMinutes: (index - 8) * 15,
                timestamp: new Date(base + (index - 8) * FRAME_INTERVAL_MS).toISOString(),
                layer,
                ready: validSampleCount
                    ? this.waitForLayer(layer, signal)
                    : Promise.resolve(false),
                mode: 'forecast',
                available: validSampleCount > 0,
                wetCellCount
            };
        }

        /** Creates one immutable-time NOAA WMS tile layer at zero opacity. */
        createObservedLayer(time) {
            return L.tileLayer.wms(RADAR_WMS_URL, {
                layers: 'conus_bref_qcd',
                styles: 'radar_reflectivity',
                format: 'image/png',
                transparent: true,
                version: '1.3.0',
                crs: L.CRS.EPSG3857,
                time,
                pane: 'radarPane',
                opacity: 0.0,
                tileSize: 256
            });
        }

        /** Waits until Leaflet reports completion of the layer's first visible tiles. */
        waitForLayer(layer, signal) {
            return new Promise(resolve => {
                let timeout;
                let cancel;
                const finish = loaded => {
                    window.clearTimeout(timeout);
                    layer.off('load', onLoad);
                    signal?.removeEventListener('abort', onAbort);
                    this.pendingLayerWaits.delete(cancel);
                    resolve(loaded);
                };
                const onLoad = () => finish(true);
                const onAbort = () => finish(false);
                cancel = () => finish(false);
                this.pendingLayerWaits.add(cancel);
                layer.once('load', onLoad);
                signal?.addEventListener('abort', onAbort, { once: true });
                if (signal?.aborted) {
                    finish(false);
                    return;
                }
                timeout = window.setTimeout(() => finish(false), 12000);
            });
        }

        /** Debounces viewport sampling after the map has finished moving. */
        scheduleForecastViewportRefresh() {
            if (!this.frames.length || this.windowBase === null || !this.map) return;
            if (this.viewportRefreshTimer !== null) {
                window.clearTimeout(this.viewportRefreshTimer);
            }
            const sessionId = this.sessionId;
            this.viewportRefreshTimer = window.setTimeout(() => {
                this.viewportRefreshTimer = null;
                this.refreshForecastViewport(sessionId);
            }, FORECAST_MOVE_DEBOUNCE_MS);
        }

        /** Refreshes forecast overlays without replacing observed frames or playback state. */
        async refreshForecastViewport(sessionId) {
            if (sessionId !== this.sessionId || !this.frames.length) return;
            if (this.refreshingSessionId === sessionId) {
                if (this.viewportRefreshTimer !== null) {
                    window.clearTimeout(this.viewportRefreshTimer);
                }
                this.viewportRefreshTimer = window.setTimeout(() => {
                    this.viewportRefreshTimer = null;
                    this.refreshForecastViewport(sessionId);
                }, 1000);
                return;
            }
            if (this.viewportAbortController) this.viewportAbortController.abort();
            const controller = new AbortController();
            this.viewportAbortController = controller;
            const base = this.windowBase;
            try {
                const forecast = await this.fetchForecastGrid(base, controller.signal);
                if (controller.signal.aborted || sessionId !== this.sessionId
                    || base !== this.windowBase) return;
                await this.replaceForecastFrames(forecast, base, sessionId, controller.signal);
            } catch (error) {
                if (controller.signal.aborted
                    || (error instanceof Error && error.name === 'AbortError')) return;
                console.error('Forecast viewport refresh failed.', error);
                this.statusMessage =
                    'Forecast viewport refresh failed; retaining the previous forecast grid.';
                this.updateStatusForFrame();
            } finally {
                if (this.viewportAbortController === controller) {
                    this.viewportAbortController = null;
                }
            }
        }

        /** Atomically swaps forecast overlays while retaining the selected frame. */
        async replaceForecastFrames(forecast, base, sessionId, signal) {
            const frames = Array.from({ length: 8 }, (_, step) =>
                this.createForecastFrame(step + 9, base, forecast, signal)
            );
            frames.forEach(frame => frame.layer.addTo(this.map));
            await Promise.all(frames.map(frame => frame.ready));
            if (signal.aborted || sessionId !== this.sessionId || base !== this.windowBase) {
                frames.forEach(frame => this.map.removeLayer(frame.layer));
                return;
            }

            const oldForecastFrames = this.frames.slice(9);
            this.frames = [...this.frames.slice(0, 9), ...frames];
            this.applyFrameVisibility();
            oldForecastFrames.forEach(frame => this.map.removeLayer(frame.layer));
            this.setForecastStatus();
        }

        /** Renders the model grid with bilinear interpolation into a transparent overlay. */
        createForecastLayer(forecast, values) {
            if (!forecast || !values || !values.some(Number.isFinite)) {
                return L.layerGroup([], { pane: 'radarPane' });
            }
            const width = 512;
            const height = 512;
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Could not create the forecast canvas context.');
            const image = context.createImageData(width, height);
            const last = FORECAST_GRID_SIZE - 1;

            for (let y = 0; y < height; y++) {
                const gridY = y / (height - 1) * last;
                const row = Math.floor(gridY);
                const nextRow = Math.min(last, row + 1);
                const rowFraction = gridY - row;
                for (let x = 0; x < width; x++) {
                    const gridX = x / (width - 1) * last;
                    const column = Math.floor(gridX);
                    const nextColumn = Math.min(last, column + 1);
                    const columnFraction = gridX - column;
                    let weightedAmount = 0;
                    let totalWeight = 0;
                    const topLeft = values[row * FORECAST_GRID_SIZE + column];
                    const topRight = values[row * FORECAST_GRID_SIZE + nextColumn];
                    const bottomLeft = values[nextRow * FORECAST_GRID_SIZE + column];
                    const bottomRight = values[nextRow * FORECAST_GRID_SIZE + nextColumn];
                    let weight = (1 - rowFraction) * (1 - columnFraction);
                    if (Number.isFinite(topLeft)) {
                        weightedAmount += topLeft * weight;
                        totalWeight += weight;
                    }
                    weight = (1 - rowFraction) * columnFraction;
                    if (Number.isFinite(topRight)) {
                        weightedAmount += topRight * weight;
                        totalWeight += weight;
                    }
                    weight = rowFraction * (1 - columnFraction);
                    if (Number.isFinite(bottomLeft)) {
                        weightedAmount += bottomLeft * weight;
                        totalWeight += weight;
                    }
                    weight = rowFraction * columnFraction;
                    if (Number.isFinite(bottomRight)) {
                        weightedAmount += bottomRight * weight;
                        totalWeight += weight;
                    }
                    if (!totalWeight) continue;

                    const amount = weightedAmount / totalWeight;
                    if (amount <= 0) continue;
                    const style = this.reflectivityStyle(amount);
                    if (!style || style.opacity <= 0) continue;
                    const offset = (y * width + x) * 4;
                    image.data[offset] = style.rgb[0];
                    image.data[offset + 1] = style.rgb[1];
                    image.data[offset + 2] = style.rgb[2];
                    image.data[offset + 3] = Math.round(style.opacity * 255);
                }
            }
            context.putImageData(image, 0, 0);
            const bounds = L.latLngBounds(
                [forecast.south, forecast.west],
                [forecast.north, forecast.east]
            );
            return L.imageOverlay(canvas.toDataURL('image/png'), bounds, {
                pane: 'radarPane',
                opacity: 0,
                interactive: false
            });
        }

        /** Converts any positive precipitation into at least 15 dBZ using NOAA's SLD. */
        reflectivityStyle(precipitationMm) {
            const rainRateMmPerHour = precipitationMm * 4;
            if (rainRateMmPerHour <= 0) return null;
            const dbz = Math.max(15, Math.min(
                80,
                10 * Math.log10(200 * Math.pow(rainRateMmPerHour, 1.6))
            ));
            const ramp = this.colorRamp.length ? this.colorRamp : this.defaultColorRamp();
            let upperIndex = ramp.findIndex(entry => entry.quantity >= dbz);
            if (upperIndex < 0) upperIndex = ramp.length - 1;
            const upper = ramp[upperIndex];
            const lower = ramp[Math.max(0, upperIndex - 1)];
            const range = upper.quantity - lower.quantity;
            const fraction = range > 0 ? (dbz - lower.quantity) / range : 0;
            const lowerRgb = this.hexToRgb(lower.color);
            const upperRgb = this.hexToRgb(upper.color);
            const rgb = lowerRgb.map((component, index) =>
                Math.round(component + (upperRgb[index] - component) * fraction)
            );
            const opacity = lower.opacity + (upper.opacity - lower.opacity) * fraction;
            return { color: `rgb(${rgb.join(',')})`, rgb, opacity };
        }

        /** Converts a six-digit hex color into RGB channel values. */
        hexToRgb(hex) {
            return [
                Number.parseInt(hex.slice(1, 3), 16),
                Number.parseInt(hex.slice(3, 5), 16),
                Number.parseInt(hex.slice(5, 7), 16)
            ];
        }

        /** Fetches active warnings affecting the selected location. */
        async fetchWarnings(signal) {
            const location = this.getSelectedLocation();
            const url = new URL(NWS_ALERTS_URL);
            if (Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude)) {
                url.searchParams.set('point', `${location.latitude},${location.longitude}`);
            }
            const response = await fetch(url, {
                signal,
                headers: { Accept: 'application/geo+json' }
            });
            if (!response.ok) {
                throw new Error(`NWS warnings request failed (${response.status}).`);
            }
            const data = await response.json();
            if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
                throw new Error('NWS returned invalid warning GeoJSON.');
            }
            return data.features.filter(feature =>
                feature?.geometry
                && ['Polygon', 'MultiPolygon'].includes(feature.geometry.type)
                && WARNING_COLORS[feature.properties?.event]
            );
        }

        /** Replaces warning polygons while retaining the last successful data on error. */
        showWarnings(features) {
            if (this.warningsLayer) this.map.removeLayer(this.warningsLayer);
            this.warningsLayer = L.geoJSON(
                { type: 'FeatureCollection', features },
                {
                    pane: 'warningsPane',
                    style: feature => ({
                        color: WARNING_COLORS[feature.properties.event],
                        weight: 2.5,
                        fillColor: WARNING_COLORS[feature.properties.event],
                        fillOpacity: 0.15
                    }),
                    onEachFeature: (feature, layer) => {
                        layer.bindPopup(this.makeWarningPopup(feature.properties));
                    }
                }
            );
            this.applyWarningsVisibility();
        }

        /** Builds a safe DOM popup for an NWS warning. */
        makeWarningPopup(properties) {
            const content = document.createElement('div');
            const event = document.createElement('strong');
            event.textContent = properties.event || 'Weather warning';
            content.appendChild(event);

            const expires = document.createElement('p');
            const expiry = properties.expires ? new Date(properties.expires) : null;
            expires.textContent = `Expires: ${expiry && Number.isFinite(expiry.getTime())
                ? new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZoneName: 'short'
                }).format(expiry)
                : 'Unavailable'}`;
            content.appendChild(expires);

            if (properties.headline) {
                const headline = document.createElement('p');
                headline.textContent = properties.headline;
                content.appendChild(headline);
            }
            return content;
        }

        /** Applies warning pane visibility based on the control checkbox. */
        applyWarningsVisibility() {
            if (!this.map || !this.warningsLayer) return;
            if (this.warningsVisible) this.warningsLayer.addTo(this.map);
            else this.map.removeLayer(this.warningsLayer);
        }

        /** Finds the nearest valid timestamp within an allowed range. */
        closestTimestamp(times, target, maximumDifference) {
            const match = times.reduce((best, candidate) => {
                const difference = Math.abs(candidate.time - target);
                return difference < best.difference
                    ? { candidate, difference }
                    : best;
            }, { candidate: null, difference: Infinity });
            return match.difference <= maximumDifference ? match.candidate : null;
        }

        /** Finds the nearest time index in a model timeline. */
        closestTimeIndex(times, target, maximumDifference) {
            const match = times.reduce((best, value, index) => {
                const timestamp = /(?:Z|[+-]\d\d:\d\d)$/i.test(value)
                    ? Date.parse(value)
                    : Date.parse(`${value}Z`);
                const difference = Math.abs(timestamp - target);
                return difference < best.difference
                    ? { index, difference }
                    : best;
            }, { index: -1, difference: Infinity });
            return match.difference <= maximumDifference ? match.index : -1;
        }

        /** Updates the timeline display and active frame. */
        showFrame(index) {
            if (!this.frames.length) return;
            this.frameIndex = Math.max(0, Math.min(8, Math.round(index)));
            this.applyFrameVisibility();
        }

        /** Changes the active radar frame without changing WMS time parameters. */
        applyFrameVisibility() {
            if (!this.frames.length) return;
            this.frames.forEach((frame, index) => {
                const opacity = this.radarVisible && index === this.frameIndex ? 0.7 : 0;
                if (typeof frame.layer.setOpacity === 'function') {
                    frame.layer.setOpacity(opacity);
                } else if (typeof frame.layer.setStyle === 'function') {
                    frame.layer.setStyle({ fillOpacity: opacity });
                }
            });
            this.showFrameLabel();
        }

        /** Updates timestamp and observed/forecast labels for the selected frame. */
        showFrameLabel() {
            const frame = this.frames[this.frameIndex];
            if (!frame) return;
            const timestamp = new Date(Date.parse(frame.timestamp));
            document.getElementById('radar-timestamp').textContent =
                Number.isFinite(timestamp.getTime())
                    ? new Intl.DateTimeFormat(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                        timeZoneName: 'short'
                    }).format(timestamp)
                    : 'Time unavailable';
            const mode = document.getElementById('radar-mode');
            mode.textContent = 'OBSERVED';
            mode.classList.toggle('is-forecast', frame.mode === 'forecast');
            document.getElementById('radar-timeline').value = String(this.frameIndex);
            this.updateStatusForFrame(frame);
        }

        /** Explains a blank forecast frame when its data is dry or unavailable. */
        updateStatusForFrame(frame = this.frames[this.frameIndex]) {
            let detail = '';
            if (frame?.mode === 'forecast' && !frame.available) {
                detail = ' Forecast precipitation data is unavailable for this time.';
            } else if (frame?.mode === 'forecast' && frame.wetCellCount === 0) {
                detail = ' No model precipitation is forecast in the sampled area at this time.';
            }
            document.getElementById('radar-status').textContent =
                `${this.statusMessage}${detail}`;
        }

        /** Starts or pauses the 500ms-per-frame meteorological timeline. */
        setPlaying(playing) {
            this.setPlayingState(playing);
            this.clearPlayback();
            if (!playing || !this.frames.length) return;
            const delay = this.frameIndex === 8 ? NOW_PAUSE_MS : PLAYBACK_STEP_MS;
            this.playbackTimer = window.setTimeout(() => {
                this.showFrame((this.frameIndex + 1) % 9);
                this.setPlaying(true);
            }, delay);
        }

        /** Updates the play/pause button's icon and accessible text. */
        setPlayingState(playing) {
            this.playing = playing;
            const button = document.getElementById('radar-play-toggle');
            const icon = button.querySelector('.button-icon');
            const label = playing ? 'Pause' : 'Play';
            icon.classList.toggle('fa-pause', playing);
            icon.classList.toggle('fa-play', !playing);
            button.querySelector('.button-label').textContent = label;
            button.setAttribute('aria-label', `${label} radar`);
            button.title = `${label} radar`;
        }

        /** Clears the pending animation timer. */
        clearPlayback() {
            if (this.playbackTimer !== null) {
                window.clearTimeout(this.playbackTimer);
                this.playbackTimer = null;
            }
        }

        /** Removes all time-dependent and warning layers from the Leaflet map. */
        clearLayers() {
            if (!this.map) return;
            if (this.viewportRefreshTimer !== null) {
                window.clearTimeout(this.viewportRefreshTimer);
                this.viewportRefreshTimer = null;
            }
            if (this.viewportAbortController) {
                this.viewportAbortController.abort();
                this.viewportAbortController = null;
            }
            [...this.pendingLayerWaits].forEach(cancel => cancel());
            this.frames.forEach(frame => this.map.removeLayer(frame.layer));
            this.frames = [];
            if (this.warningsLayer) {
                this.map.removeLayer(this.warningsLayer);
                this.warningsLayer = null;
            }
            this.windowBase = null;
        }

        /** Displays the latest radar/network status without exposing details in popups. */
        setStatus(message) {
            this.statusMessage = message;
            this.updateStatusForFrame();
        }

        /** Shows or hides the map-covering indicator while radar tiles are loading. */
        setLoading(loading) {
            document.getElementById('radar-loading').classList.toggle('hidden', !loading);
        }
    }

    app.RadarController = RadarController;
})(window.MyWeather || (window.MyWeather = {}));
