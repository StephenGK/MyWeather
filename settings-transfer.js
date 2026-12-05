/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_SettingsTransfer
 *
 * Creates size-aware settings links and reviews validated incoming transfers.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Added settings and location transfer
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
    const DEFAULT_MAX_URL_LENGTH = 8192; // Set window.MyWeather.transferUrlLengthLimitOverride to override.
    const MAX_IMPORT_TOKEN_LENGTH = 16384;
    const TRANSFER_FRAGMENT_KEY = 'mw-import';
    const SETTINGS_KEYS = [
        'showDaylightOnly',
        'showFreezeLine',
        'showHourLines',
        'scaleChartsTemperature',
        'scaleChartsWindspeed',
        'labelAllTemperatures',
        'labelWindSpeedsDirections',
        'rainChanceMinimum',
        'hideLegend',
        'autoRefreshTime',
        'autoRefreshUnits'
    ];
    const SETTING_LABELS = {
        showDaylightOnly: 'Show daylight only',
        showFreezeLine: 'Show freeze line',
        showHourLines: 'Show hour lines',
        scaleChartsTemperature: 'Scale charts to same temperature',
        scaleChartsWindspeed: 'Scale charts to same windspeed',
        labelAllTemperatures: 'Label all temperatures',
        labelWindSpeedsDirections: 'Label wind speeds and directions',
        rainChanceMinimum: 'Label rain chances minimum',
        hideLegend: 'Hide legend',
        autoRefreshTime: 'Auto Refresh time',
        autoRefreshUnits: 'Auto Refresh units'
    };

    /**
     * Converts a UTF-8 string to unpadded URL-safe Base64.
     * @param {string} value Text to encode.
     * @returns {string} URL-safe Base64 text.
     */
    function encodeBase64Url(value) {
        const bytes = new TextEncoder().encode(value);
        let binary = '';
        bytes.forEach(byte => {
            binary += String.fromCharCode(byte);
        });
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    /**
     * Decodes unpadded URL-safe Base64 as UTF-8.
     * @param {string} value URL-safe Base64 text.
     * @returns {string} Decoded text.
     * @throws {Error} If the value is malformed or invalid UTF-8.
     */
    function decodeBase64Url(value) {
        if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) {
            throw new Error('The transfer link contains invalid encoding.');
        }

        const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
        let binary;
        try {
            binary = atob(padded);
        } catch {
            throw new Error('The transfer link contains invalid encoding.');
        }

        const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
            throw new Error('The transfer link is not valid UTF-8.');
        }
    }

    /**
     * Manages export sizing and review-before-apply settings imports.
     * @class
     */
    class SettingsTransferController {
        /**
         * @param {object} dependencies Transfer collaborators.
         * @param {object} dependencies.settings SettingsController instance.
         * @param {object} dependencies.locations LocationsController instance.
         * @param {(open: boolean) => void} dependencies.setSettingsPanelOpen
         */
        constructor({ settings, locations, setSettingsPanelOpen }) {
            this.settings = settings;
            this.locations = locations;
            this.setSettingsPanelOpen = setSettingsPanelOpen;
            this.payload = null;
            this.settingDifferences = [];
            this.locationActions = [];
            this.historyWarning = '';
            this.importRequestId = 0;
        }

        /**
         * Returns the active URL limit, supporting a runtime testing override.
         * Set window.MyWeather.transferUrlLengthLimitOverride to a small integer
         * to exercise the location-selection flow.
         * @returns {number} Maximum full URL length.
         */
        getMaxUrlLength() {
            const override = app.transferUrlLengthLimitOverride;
            return Number.isInteger(override) && override > 0
                ? override
                : DEFAULT_MAX_URL_LENGTH;
        }

        /**
         * Creates a complete, validated transfer package from the current state.
         * @param {object} settings Settings to transfer.
         * @param {object} locationState Saved locations to transfer.
         * @returns {object} Versioned transfer package.
         */
        createPayload(settings, locationState) {
            const validatedSettings = this.settings.validate(settings);
            const validatedLocations = this.locations.validateTransferState(locationState);
            return {
                version: 1,
                settings: validatedSettings,
                locationState: validatedLocations
            };
        }

        /**
         * Encodes a payload into an application URL fragment.
         * @param {object} payload Validated transfer package.
         * @returns {string} Share URL.
         */
        createUrl(payload) {
            const url = new URL(window.location.href);
            url.hash = `${TRANSFER_FRAGMENT_KEY}=${encodeBase64Url(JSON.stringify(payload))}`;
            return url.href;
        }

        /**
         * Builds a URL and reports its full length against the active limit.
         * @param {object} locations Saved locations to include.
         * @returns {{url: string, length: number, limit: number, fits: boolean}}
         */
        measureUrl(locations) {
            const payload = this.createPayload(
                this.settings.readFromControls(),
                {
                    locations,
                    selectedId: null
                }
            );
            const url = this.createUrl(payload);
            const limit = this.getMaxUrlLength();
            return {
                url,
                length: url.length,
                limit,
                fits: url.length <= limit
            };
        }

        /** Binds the export controls and checks for an incoming transfer fragment. */
        initialize() {
            document.getElementById('create-transfer-link').addEventListener(
                'click',
                () => this.createExport()
            );
            document.getElementById('copy-transfer-link').addEventListener(
                'click',
                () => this.copyExportLink()
            );
            document.getElementById('apply-settings-import').addEventListener(
                'click',
                () => this.applyImport()
            );
            document.getElementById('cancel-settings-import').addEventListener(
                'click',
                () => this.closeImport()
            );

            window.addEventListener('hashchange', () => this.openIncomingImport());
            this.openIncomingImport();
        }

        /** Opens a review panel when a transfer fragment is present. */
        openIncomingImport() {
            const token = this.takeIncomingToken();
            if (token === null) return;

            const requestId = ++this.importRequestId;
            this.setSettingsPanelOpen(true);
            this.openImportPanel();
            this.prepareImport(token, requestId);
        }

        /** Removes the one-time transfer fragment from the current history entry. */
        takeIncomingToken() {
            const url = new URL(window.location.href);
            const fragment = new URLSearchParams(url.hash.slice(1));
            if (!fragment.has(TRANSFER_FRAGMENT_KEY)) return null;
            const token = fragment.get(TRANSFER_FRAGMENT_KEY);

            fragment.delete(TRANSFER_FRAGMENT_KEY);
            url.hash = fragment.toString();
            try {
                history.replaceState(history.state, '', url.href);
            } catch (error) {
                this.historyWarning =
                    'The import link could not be removed from this history entry. '
                    + 'No changes will be made without pressing Apply.';
                console.error(error);
            }
            return token;
        }

        /** Opens the import panel without changing any saved data. */
        openImportPanel() {
            document.getElementById('settings-groups').classList.add('hidden');
            document.getElementById('settings-import-panel').classList.remove('hidden');
            document.getElementById('settings-import-choices').classList.add('hidden');
            document.getElementById('settings-import-result').classList.add('hidden');
            document.getElementById('settings-import-error').classList.add('hidden');
            document.getElementById('settings-import-summary').textContent =
                'Validating the transfer link...';
            document.getElementById('settings-import-heading').focus();
        }

        /** Returns to the settings controls and clears pending import state. */
        closeImport() {
            this.payload = null;
            this.settingDifferences = [];
            this.locationActions = [];
            document.getElementById('settings-import-panel').classList.add('hidden');
            document.getElementById('settings-groups').classList.remove('hidden');
        }

        /**
         * Validates the decoded envelope and all nested settings and locations.
         * @param {string} token Encoded transfer data.
         * @returns {object} Normalized transfer package.
         * @throws {Error} If the token or its contents are invalid.
         */
        decodePayload(token) {
            if (token.length > MAX_IMPORT_TOKEN_LENGTH) {
                throw new Error('The transfer link is too large to import.');
            }

            let parsed;
            try {
                parsed = JSON.parse(decodeBase64Url(token));
            } catch (error) {
                if (error instanceof Error && error.message.startsWith('The transfer link')) {
                    throw error;
                }
                throw new Error('The transfer data could not be read.');
            }

            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
                || !this.hasExactKeys(parsed, ['version', 'settings', 'locationState'])
                || parsed.version !== 1) {
                throw new Error('The transfer data has an unsupported or invalid format.');
            }

            const expectedSettings = Object.keys(this.settings.readFromControls()).sort();
            if (!parsed.settings || typeof parsed.settings !== 'object'
                || Array.isArray(parsed.settings)
                || !this.hasExactKeys(parsed.settings, expectedSettings)) {
                throw new Error('The transfer settings do not match the supported settings format.');
            }
            const settings = this.settings.validate(parsed.settings);
            if (!this.hasExactKeys(parsed.locationState, ['locations', 'selectedId'])
                || !Array.isArray(parsed.locationState.locations)) {
                throw new Error('The transfer locations do not match the supported format.');
            }

            parsed.locationState.locations.forEach(location => {
                if (!this.hasExactKeys(location, ['id', 'name', 'latitude', 'longitude'])
                    || typeof location.name !== 'string'
                    || location.name.length > 80) {
                    throw new Error('A transferred location has invalid fields.');
                }
            });
            const locationState = this.locations.validateTransferState(parsed.locationState);
            return { version: 1, settings, locationState };
        }

        /**
         * Checks that an object has precisely the expected enumerable fields.
         * @param {object} value Candidate object.
         * @param {string[]} keys Expected field names.
         * @returns {boolean} Whether the field sets are identical.
         */
        hasExactKeys(value, keys) {
            return Boolean(value && typeof value === 'object' && !Array.isArray(value)
                && Object.keys(value).length === keys.length
                && keys.every(key => Object.prototype.hasOwnProperty.call(value, key)));
        }

        /** Decodes the incoming transfer and builds reviewable differences. */
        async prepareImport(token, requestId) {
            try {
                const payload = this.decodePayload(token);
                await this.locations.stateReady;
                if (requestId !== this.importRequestId) return;
                this.payload = payload;
                this.buildDifferences();
                this.renderImport();
            } catch (error) {
                if (requestId !== this.importRequestId) return;
                this.showImportError(error);
            }
        }

        /** Creates setting and coordinate-based location differences. */
        buildDifferences() {
            const currentSettings = this.settings.readFromControls();
            this.settingDifferences = SETTINGS_KEYS
                .filter(key => currentSettings[key] !== this.payload.settings[key])
                .map(key => ({ key, current: currentSettings[key], incoming: this.payload.settings[key] }));

            const currentState = this.locations.getTransferState();
            const groups = new Map();
            this.payload.locationState.locations.forEach(location => {
                const key = this.coordinateKey(location);
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(location);
            });

            this.locationActions = [];
            groups.forEach((incomingLocations, key) => {
                const matches = currentState.locations.filter(
                    location => this.coordinateKey(location) === key
                );
                if (matches.length > 1) {
                    throw new Error(
                        `More than one saved location has the coordinates ${key}; `
                        + 'the import cannot safely choose which one to update.'
                    );
                }

                const existing = matches[0] || null;
                const names = [...new Set(incomingLocations.map(location => location.name))];
                const choices = names.filter(name => !existing || name !== existing.name);
                if (choices.length === 0) return;

                this.locationActions.push({
                    type: existing ? 'rename' : 'add',
                    key,
                    existing,
                    incomingLocations,
                    choices
                });
            });
        }

        /**
         * Creates a stable coordinate identity using the app's six-decimal precision.
         * @param {object} location Location record.
         * @returns {string} Rounded latitude/longitude key.
         */
        coordinateKey(location) {
            return `${Number(location.latitude.toFixed(6))},${Number(location.longitude.toFixed(6))}`;
        }

        /** Renders the pending differences and selected actions. */
        renderImport() {
            const settingsOptions = document.getElementById('settings-import-setting-options');
            const locationOptions = document.getElementById('settings-import-location-options');
            settingsOptions.replaceChildren();
            locationOptions.replaceChildren();

            this.settingDifferences.forEach((difference, index) => {
                const label = this.createCheckboxOption(
                    'setting',
                    index,
                    `${SETTING_LABELS[difference.key]}: `
                        + `${this.displayValue(difference.key, difference.current)} → `
                        + this.displayValue(difference.key, difference.incoming)
                );
                settingsOptions.appendChild(label);
            });
            if (this.settingDifferences.length === 0) {
                settingsOptions.appendChild(this.createNote('All imported settings already match.'));
            }

            this.locationActions.forEach((action, index) => {
                const selectedName = action.choices[0];
                const sourceNames = action.choices.length > 1
                    ? `${action.choices.length} names share these coordinates`
                    : selectedName;
                const description = action.type === 'add'
                    ? `Add ${sourceNames} (${action.key})`
                    : `Rename ${action.existing.name} to ${sourceNames} (${action.key})`;
                const label = this.createCheckboxOption('location', index, description);
                if (action.choices.length > 1) {
                    const select = document.createElement('select');
                    select.dataset.locationNameIndex = String(index);
                    action.choices.forEach(name => {
                        const option = document.createElement('option');
                        option.value = name;
                        option.textContent = name;
                        select.appendChild(option);
                    });
                    label.appendChild(select);
                }
                locationOptions.appendChild(label);
            });
            if (this.locationActions.length === 0) {
                locationOptions.appendChild(
                    this.createNote('All imported locations already exist with matching names.')
                );
            }

            const sourceLocationCount = this.payload.locationState.locations.length;
            const uniqueLocationCount = new Set(
                this.payload.locationState.locations.map(location => this.coordinateKey(location))
            ).size;
            document.getElementById('settings-import-summary').textContent =
                `The link contains ${this.settingDifferences.length} changed setting(s) and `
                + `${uniqueLocationCount} distinct saved location(s) `
                + `(${sourceLocationCount} source record(s)). Nothing changes until you apply it.`
                + (this.historyWarning ? ` ${this.historyWarning}` : '');
            document.getElementById('settings-import-error').classList.add('hidden');
            document.getElementById('settings-import-choices').classList.remove('hidden');
            document.getElementById('settings-import-result').classList.add('hidden');
            document.getElementById('apply-settings-import').disabled =
                this.settingDifferences.length === 0 && this.locationActions.length === 0;
        }

        /**
         * Creates a checkbox option using text nodes only.
         * @param {'setting'|'location'} type Option category.
         * @param {number} index Option index.
         * @param {string} text Human-readable description.
         * @returns {HTMLLabelElement} Configured option label.
         */
        createCheckboxOption(type, index, text) {
            const label = document.createElement('label');
            label.className = 'transfer-option';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = true;
            const dataKey = type === 'export-location'
                ? 'exportLocationIndex'
                : `${type}Index`;
            input.dataset[dataKey] = String(index);
            const description = document.createElement('span');
            description.textContent = text;
            label.append(input, description);
            return label;
        }

        /**
         * Creates an informational paragraph for an empty option group.
         * @param {string} text Message to display.
         * @returns {HTMLParagraphElement} Informational element.
         */
        createNote(text) {
            const note = document.createElement('p');
            note.className = 'setting-description';
            note.textContent = text;
            return note;
        }

        /**
         * Formats values for the import review list.
         * @param {string} key Setting key.
         * @param {boolean|number|string} value Setting value.
         * @returns {string} Human-readable setting value.
         */
        displayValue(key, value) {
            if (typeof value === 'boolean') return value ? 'On' : 'Off';
            if (key === 'rainChanceMinimum') return `${value}%`;
            if (key === 'autoRefreshUnits') {
                return value === 'hours' ? 'Hours' : 'Minutes';
            }
            return String(value);
        }

        /** Applies only the checked settings and location actions. */
        applyImport() {
            try {
                this.applyImportChanges();
            } catch (error) {
                this.showImportError(error);
            }
        }

        /** Builds and validates the selected import changes before committing them. */
        applyImportChanges() {
            if (!this.payload) return;

            const currentSettings = this.settings.readFromControls();
            const nextSettings = { ...currentSettings };
            const selectedSettingKeys = new Set(
                [...document.querySelectorAll('[data-setting-index]:checked')]
                    .map(input => this.settingDifferences[Number(input.dataset.settingIndex)].key)
            );
            selectedSettingKeys.forEach(key => {
                nextSettings[key] = this.payload.settings[key];
            });

            const currentState = this.locations.getTransferState();
            const nextLocations = currentState.locations.map(location => ({ ...location }));
            const selectedActions = [...document.querySelectorAll('[data-location-index]:checked')]
                .map(input => Number(input.dataset.locationIndex));
            const appliedLocationActions = [];
            const usedIds = new Set(nextLocations.map(location => location.id));

            selectedActions.forEach(index => {
                const action = this.locationActions[index];
                const select = document.querySelector(`[data-location-name-index="${index}"]`);
                const name = select ? select.value : action.choices[0];
                if (action.type === 'rename') {
                    const target = nextLocations.find(location => location.id === action.existing.id);
                    if (!target) {
                        throw new Error('A saved location changed while the import was open. Review it again.');
                    }
                    target.name = name;
                    appliedLocationActions.push(action);
                    return;
                }

                const source = action.incomingLocations.find(location => location.name === name)
                    || action.incomingLocations[0];
                let id = source.id;
                if (usedIds.has(id)) {
                    id = this.createLocationId(usedIds);
                }
                usedIds.add(id);
                nextLocations.push({ ...source, id, name });
                appliedLocationActions.push(action);
            });

            let validatedSettings;
            let validatedLocationState;
            try {
                validatedSettings = this.settings.validate(nextSettings);
                validatedLocationState = this.locations.validateTransferState({
                    locations: nextLocations,
                    selectedId: currentState.selectedId
                });
            } catch (error) {
                this.showImportError(error);
                return;
            }

            if (selectedSettingKeys.size === 0 && appliedLocationActions.length === 0) {
                this.showImportResult('No changes were selected.');
                return;
            }

            this.commitImport(
                currentSettings,
                validatedSettings,
                validatedLocationState,
                selectedSettingKeys,
                appliedLocationActions
            );
        }

        /**
         * Persists selected changes and rolls back both stores if a write fails.
         * @param {object} currentSettings Receiver's current settings.
         * @param {object} nextSettings Validated settings after import.
         * @param {object} nextState Validated locations after import.
         * @param {Set<string>} settingKeys Selected setting keys.
         * @param {object[]} locationActions Selected location actions.
         */
        commitImport(
            currentSettings,
            nextSettings,
            nextState,
            settingKeys,
            locationActions
        ) {
            const settingsKey = app.SettingsController.STORAGE_KEY;
            const locationsKey = app.LocationStore.STORAGE_KEY;
            let previousSettings;
            let previousLocations;
            try {
                previousSettings = localStorage.getItem(settingsKey);
                previousLocations = localStorage.getItem(locationsKey);
            } catch (error) {
                this.showImportError(new Error(
                    `Import could not read the current saved data: ${error.message || String(error)}`
                ));
                return;
            }

            try {
                if (settingKeys.size > 0) this.settings.save(nextSettings);
                if (locationActions.length > 0) {
                    this.locations.saveImportedLocations(nextState.locations);
                }
            } catch (error) {
                const rollbackErrors = [];
                try {
                    this.restoreStorageValue(settingsKey, previousSettings);
                } catch (rollbackError) {
                    rollbackErrors.push(`settings rollback failed: ${rollbackError.message || String(rollbackError)}`);
                }
                try {
                    this.restoreStorageValue(locationsKey, previousLocations);
                    this.locations.reloadAfterTransferRollback();
                    this.settings.apply(currentSettings);
                } catch (rollbackError) {
                    rollbackErrors.push(`location rollback failed: ${rollbackError.message || String(rollbackError)}`);
                }
                const rollbackMessage = rollbackErrors.length
                    ? ` ${rollbackErrors.join('; ')}. Reload the page and check saved data.`
                    : '';
                this.showImportError(new Error(
                    `Import could not be saved: ${error.message || String(error)}.${rollbackMessage}`
                ));
                return;
            }

            this.settings.apply(nextSettings);
            if ([...settingKeys].some(key =>
                key !== 'autoRefreshTime' && key !== 'autoRefreshUnits'
            )) {
                this.settings.forecast.rerenderForSettings();
            }
            if (settingKeys.has('autoRefreshTime') || settingKeys.has('autoRefreshUnits')) {
                this.settings.forecast.scheduleAutoRefresh();
            }

            const renamed = locationActions.filter(action => action.type === 'rename').length;
            const added = locationActions.filter(action => action.type === 'add').length;
            this.showImportResult(
                `Imported ${settingKeys.size} setting(s), added ${added} location(s), `
                + `and renamed ${renamed} location(s). Your selected location was kept.`
            );
        }

        /**
         * Creates a unique saved-location ID when a source ID already exists.
         * @param {Set<string>} usedIds Existing location IDs.
         * @returns {string} A new location ID.
         */
        createLocationId(usedIds) {
            let id;
            do {
                id = `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            } while (usedIds.has(id));
            return id;
        }

        /**
         * Restores a previous local-storage value for transaction rollback.
         * @param {string} key Storage key.
         * @param {string|null} value Previous value.
         */
        restoreStorageValue(key, value) {
            if (value === null) {
                localStorage.removeItem(key);
            } else {
                localStorage.setItem(key, value);
            }
        }

        /** Shows a successful import summary and hides the choices. */
        showImportResult(message) {
            const result = document.getElementById('settings-import-result');
            result.textContent = message;
            result.classList.remove('hidden');
            document.getElementById('settings-import-choices').classList.add('hidden');
            document.getElementById('settings-import-error').classList.add('hidden');
        }

        /** Displays an import failure without changing persisted settings. */
        showImportError(error) {
            const element = document.getElementById('settings-import-error');
            element.textContent = error instanceof Error ? error.message : String(error);
            if (this.historyWarning) {
                element.textContent += ` ${this.historyWarning}`;
            }
            element.classList.remove('hidden');
            document.getElementById('settings-import-choices').classList.add('hidden');
            document.getElementById('apply-settings-import').disabled = true;
            console.error(error);
        }

        /** Starts an export and reveals location choices only if the URL is too long. */
        createExport() {
            const exportPanel = document.getElementById('transfer-export');
            const error = document.getElementById('transfer-export-error');
            const picker = document.getElementById('transfer-location-picker');
            exportPanel.classList.remove('hidden');
            error.textContent = '';
            error.classList.add('hidden');
            document.getElementById('transfer-location-options').replaceChildren();
            document.getElementById('copy-transfer-link').textContent = 'Copy link';

            let state;
            try {
                state = this.locations.getTransferState();
                const measurement = this.measureUrl(state.locations);
                this.updateExportUsage(measurement);
                if (!measurement.fits) {
                    picker.classList.remove('hidden');
                    state.locations.forEach((location, index) => {
                        const option = this.createCheckboxOption(
                            'export-location',
                            index,
                            `${location.name} (${this.coordinateKey(location)})`
                        );
                        option.querySelector('input').checked = true;
                        option.querySelector('input').addEventListener(
                            'change',
                            () => this.updateExportFromSelection(state)
                        );
                        document.getElementById('transfer-location-options').appendChild(option);
                    });
                    this.updateExportFromSelection(state);
                    return;
                }

                picker.classList.add('hidden');
                this.showExportLink(measurement);
            } catch (caught) {
                error.textContent = caught instanceof Error ? caught.message : String(caught);
                error.classList.remove('hidden');
                document.getElementById('copy-transfer-link').disabled = true;
                document.getElementById('transfer-link').value = '';
            }
        }

        /** Rebuilds the share URL after the user changes included locations. */
        updateExportFromSelection(state) {
            const selectedIndices = new Set(
                [...document.querySelectorAll('[data-export-location-index]:checked')]
                    .map(input => Number(input.dataset.exportLocationIndex))
            );
            const locations = state.locations.filter((location, index) => selectedIndices.has(index));
            try {
                this.showExportLink(this.measureUrl(locations));
            } catch (error) {
                const element = document.getElementById('transfer-export-error');
                element.textContent = error instanceof Error ? error.message : String(error);
                element.classList.remove('hidden');
                document.getElementById('copy-transfer-link').disabled = true;
            }
        }

        /** Updates the displayed full-URL length and percentage. */
        updateExportUsage(measurement) {
            const percent = Math.round(measurement.length / measurement.limit * 100);
            document.getElementById('transfer-url-usage').textContent =
                `${measurement.length} / ${measurement.limit} characters (${percent}%).`;
        }

        /** Displays a link and enables copying only while it fits the URL limit. */
        showExportLink(measurement) {
            this.updateExportUsage(measurement);
            document.getElementById('transfer-link').value = measurement.url;
            const copyButton = document.getElementById('copy-transfer-link');
            copyButton.disabled = !measurement.fits;
            const error = document.getElementById('transfer-export-error');
            if (measurement.fits) {
                error.textContent = '';
                error.classList.add('hidden');
            } else {
                error.textContent =
                    'This link is still too long. Remove more locations to enable copying.';
                error.classList.remove('hidden');
            }
        }

        /** Copies the generated link or focuses it for manual copying on failure. */
        async copyExportLink() {
            const input = document.getElementById('transfer-link');
            const button = document.getElementById('copy-transfer-link');
            if (button.disabled || !input.value) return;

            try {
                if (!navigator.clipboard?.writeText) {
                    throw new Error('Clipboard access is unavailable in this browser.');
                }
                await navigator.clipboard.writeText(input.value);
                button.textContent = 'Copied';
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                const status = document.getElementById('transfer-export-error');
                status.textContent = `Copy failed: ${message} Select the link to copy it manually.`;
                status.classList.remove('hidden');
                input.focus();
                input.select();
            }
        }
    }

    app.SettingsTransferController = SettingsTransferController;
})(window.MyWeather || (window.MyWeather = {}));
