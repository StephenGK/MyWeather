/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_Settings
 *
 * Validates, stores, restores, and wires the dashboard settings controls.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Extracted settings handling from index.js
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
    const SETTINGS_STORAGE_KEY = 'my-weather-settings-v1';
    const BOOLEAN_SETTING_FIELDS = [
        ['showDaylightOnly', 'show-daylight-only'],
        ['showFreezeLine', 'show-freeze-line'],
        ['showHourLines', 'show-hour-lines'],
        ['scaleChartsTemperature', 'scale-charts-temperature'],
        ['scaleChartsWindspeed', 'scale-charts-windspeed'],
        ['labelAllTemperatures', 'label-all-temperatures'],
        ['labelWindSpeedsDirections', 'label-wind-speeds-directions'],
        ['hideLegend', 'hide-legend'],
        ['showButtonText', 'show-button-text']
    ];
    const THEME_MODES = ['light', 'system', 'dark'];
    const FORECAST_DURATIONS = [3, 7, 14, 16];
    const DATE_FORMATS = [
        'weekday-short-month',
        'short-weekday-short-month',
        'short-weekday-numeric',
        'weekday-long-month'
    ];

    /**
     * Manages settings persistence and the settings-panel controls.
     * @class
     */
    class SettingsController {
        /**
         * @param {object} dependencies Settings collaborators.
         * @param {object} dependencies.forecast Forecast lifecycle controller.
         * @param {(open: boolean) => void} dependencies.setSettingsPanelOpen
         */
        constructor({ forecast, setSettingsPanelOpen }) {
            this.forecast = forecast;
            this.setSettingsPanelOpen = setSettingsPanelOpen;
            this.systemColorSchemeQuery = window.matchMedia
                ? window.matchMedia('(prefers-color-scheme: dark)')
                : null;
        }

        /**
         * Validates a settings object before applying or saving it.
         * @param {object} value Candidate settings.
         * @returns {object} Validated settings.
         * @throws {Error} If a setting is missing or out of range.
         */
        validate(value) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
                throw new Error('Saved settings are invalid.');
            }

            const settings = {};
            BOOLEAN_SETTING_FIELDS.forEach(([key]) => {
                const hasValue = Object.prototype.hasOwnProperty.call(value, key);
                const settingValue = key === 'showButtonText' && !hasValue
                    ? true
                    : value[key];
                if (typeof settingValue !== 'boolean') {
                    throw new Error(`Saved setting "${key}" is invalid.`);
                }
                settings[key] = settingValue;
            });

            const themeMode = Object.prototype.hasOwnProperty.call(value, 'themeMode')
                ? value.themeMode
                : 'system';
            if (!THEME_MODES.includes(themeMode)) {
                throw new Error('Saved color theme is invalid.');
            }
            settings.themeMode = themeMode;

            const forecastDuration = Object.prototype.hasOwnProperty.call(value, 'forecastDuration')
                ? value.forecastDuration
                : 7;
            if (!FORECAST_DURATIONS.includes(forecastDuration)) {
                throw new Error('Saved forecast duration is invalid.');
            }
            settings.forecastDuration = forecastDuration;

            const dateFormat = Object.prototype.hasOwnProperty.call(value, 'dateFormat')
                ? value.dateFormat
                : 'weekday-short-month';
            if (!DATE_FORMATS.includes(dateFormat)) {
                throw new Error('Saved date format is invalid.');
            }
            settings.dateFormat = dateFormat;

            if (!Number.isInteger(value.rainChanceMinimum)
                || value.rainChanceMinimum < 0 || value.rainChanceMinimum > 100) {
                throw new Error('Saved precipitation chance minimum is invalid.');
            }
            if (!Number.isInteger(value.autoRefreshTime)
                || value.autoRefreshTime < 0 || value.autoRefreshTime > 60) {
                throw new Error('Saved auto refresh time is invalid.');
            }
            if (value.autoRefreshUnits !== 'minutes' && value.autoRefreshUnits !== 'hours') {
                throw new Error('Saved auto refresh units are invalid.');
            }

            settings.rainChanceMinimum = value.rainChanceMinimum;
            settings.autoRefreshTime = value.autoRefreshTime;
            settings.autoRefreshUnits = value.autoRefreshUnits;
            return settings;
        }

        /** Reads and normalizes settings from the form controls. */
        readFromControls() {
            const settings = {};
            BOOLEAN_SETTING_FIELDS.forEach(([key, id]) => {
                settings[key] = document.getElementById(id).checked;
            });
            settings.themeMode = document.getElementById('theme-mode').value;
            settings.dateFormat = document.getElementById('date-format').value;
            settings.forecastDuration = Number(
                document.getElementById('forecast-duration').value
            );
            settings.rainChanceMinimum = this.normalizeDigitsOnlyInput(
                document.getElementById('rain-chance-minimum'),
                100
            );
            settings.autoRefreshTime = this.normalizeDigitsOnlyInput(
                document.getElementById('auto-refresh-time'),
                60
            );
            settings.autoRefreshUnits = document.getElementById('auto-refresh-units').value;
            return this.validate(settings);
        }

        /** Applies a previously validated settings object to the controls. */
        apply(settings) {
            BOOLEAN_SETTING_FIELDS.forEach(([key, id]) => {
                document.getElementById(id).checked = settings[key];
            });
            document.body.classList.toggle('button-text-hidden', !settings.showButtonText);
            document.getElementById('theme-mode').value = settings.themeMode;
            this.applyColorScheme(settings.themeMode);
            document.getElementById('date-format').value = settings.dateFormat;
            document.getElementById('forecast-duration').value =
                String(settings.forecastDuration);
            this.updateForecastDurationLabel(settings.forecastDuration);
            document.getElementById('rain-chance-minimum').value =
                String(settings.rainChanceMinimum);
            document.getElementById('auto-refresh-time').value =
                String(settings.autoRefreshTime);
            document.getElementById('auto-refresh-units').value = settings.autoRefreshUnits;
        }

        /** Updates the forecast duration displayed in the page subtitle. */
        updateForecastDurationLabel(duration) {
            document.getElementById('forecast-duration-label').textContent =
                `${duration}-day hourly forecast`;
            document.getElementById('forecast').setAttribute(
                'aria-label',
                `${duration}-day weather forecast`
            );
        }

        /** Formats today's date for each date-format selector option. */
        populateDateFormatOptions() {
            const now = new Date();
            const select = document.getElementById('date-format');
            const options = {
                'weekday-short-month': new Intl.DateTimeFormat('en-US', {
                    weekday: 'long', month: 'short', day: 'numeric'
                }).format(now),
                'short-weekday-short-month': new Intl.DateTimeFormat('en-US', {
                    weekday: 'short', month: 'short', day: 'numeric'
                }).format(now),
                'short-weekday-numeric': `${new Intl.DateTimeFormat('en-US', {
                    weekday: 'short'
                }).format(now)} ${now.getMonth() + 1}/${now.getDate()}`,
                'weekday-long-month': `${new Intl.DateTimeFormat('en-US', {
                    weekday: 'long'
                }).format(now)} ${new Intl.DateTimeFormat('en-US', {
                    month: 'long'
                }).format(now)} ${now.getDate()}`
            };
            [...select.options].forEach(option => {
                option.textContent = options[option.value];
            });
        }

        /** Applies the selected or system-preferred color scheme to the document. */
        applyColorScheme(themeMode) {
            const prefersDark = this.systemColorSchemeQuery?.matches || false;
            const colorScheme = themeMode === 'dark'
                || (themeMode === 'system' && prefersDark)
                ? 'dark'
                : 'light';
            document.documentElement.dataset.colorScheme = colorScheme;
        }

        /** Loads settings from local storage, initializing defaults if needed. */
        load() {
            let saved;
            try {
                saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
            } catch {
                throw new Error('Settings could not be read from local storage.');
            }

            if (saved === null) {
                const defaults = this.readFromControls();
                this.save(defaults);
                return defaults;
            }

            let parsed;
            try {
                parsed = JSON.parse(saved);
            } catch {
                throw new Error('Saved settings could not be parsed from local storage.');
            }

            const needsSettingsMigration = !parsed
                || !Object.prototype.hasOwnProperty.call(parsed, 'showButtonText')
                || !Object.prototype.hasOwnProperty.call(parsed, 'themeMode')
                || !Object.prototype.hasOwnProperty.call(parsed, 'dateFormat')
                || !Object.prototype.hasOwnProperty.call(parsed, 'forecastDuration');
            const settings = this.validate(parsed);
            if (needsSettingsMigration) {
                try {
                    this.save(settings);
                } catch (error) {
                    this.showError(error);
                }
            }
            return settings;
        }

        /** Saves validated settings and reports storage errors to the panel. */
        save(settings) {
            try {
                localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
            } catch {
                throw new Error('Settings could not be saved to local storage.');
            }
        }

        /** Displays a settings storage/validation error. */
        showError(error) {
            const message = error instanceof Error ? error.message : String(error);
            const element = document.getElementById('settings-error');
            element.textContent = message;
            element.classList.remove('hidden');
            console.error(error);
        }

        /** Clears the settings error message. */
        clearError() {
            const element = document.getElementById('settings-error');
            element.textContent = '';
            element.classList.add('hidden');
        }

        /** Persists the current controls and presents storage failures. */
        persistFromControls() {
            try {
                this.save(this.readFromControls());
                this.clearError();
            } catch (error) {
                this.showError(error);
            }
        }

        /** Registers digit-only input behavior and normalizes the value on blur. */
        configureDigitsOnlyInput(id, maximum) {
            const input = document.getElementById(id);
            input.addEventListener('beforeinput', event => {
                if (event.data && /\D/.test(event.data)) {
                    event.preventDefault();
                }
            });
            input.addEventListener('input', () => {
                const digits = input.value.replace(/\D/g, '');
                if (input.value !== digits) input.value = digits;
            });
            input.addEventListener('blur', () => {
                this.normalizeDigitsOnlyInput(input, maximum);
            });
        }

        /**
         * Keeps only digits, clamps to the maximum, and defaults empty input to zero.
         * @param {HTMLInputElement} input Number input to normalize.
         * @param {number} maximum Maximum allowed value.
         * @returns {number} Normalized value.
         */
        normalizeDigitsOnlyInput(input, maximum) {
            const digits = input.value.replace(/\D/g, '');
            const parsed = digits ? Number(digits) : 0;
            const value = Number.isFinite(parsed) ? Math.min(parsed, maximum) : maximum;
            input.value = String(value);
            return value;
        }

        /** Persists chart-setting changes and re-renders the current forecast. */
        handleChartSettingChange() {
            this.persistFromControls();
            this.forecast.rerenderForSettings();
        }

        /** Persists the forecast duration and reloads the selected forecast. */
        handleForecastDurationChange() {
            const duration = Number(document.getElementById('forecast-duration').value);
            this.updateForecastDurationLabel(duration);
            this.persistFromControls();
            this.forecast.update();
        }

        /** Persists automatic-refresh changes and reschedules the timer. */
        handleAutoRefreshSettingChange() {
            this.persistFromControls();
            this.forecast.scheduleAutoRefresh();
        }

        /** Initializes settings from storage and binds their controls. */
        initialize() {
            this.populateDateFormatOptions();
            try {
                this.apply(this.load());
            } catch (error) {
                this.showError(error);
                this.setSettingsPanelOpen(true);
            }

            this.configureDigitsOnlyInput('rain-chance-minimum', 100);
            this.configureDigitsOnlyInput('auto-refresh-time', 60);
            document.getElementById('forecast-duration').addEventListener(
                'change',
                () => this.handleForecastDurationChange()
            );
            const chartSettingIds = [
                'show-daylight-only',
                'show-freeze-line',
                'show-hour-lines',
                'scale-charts-temperature',
                'scale-charts-windspeed',
                'label-all-temperatures',
                'label-wind-speeds-directions',
                'hide-legend'
            ];
            chartSettingIds.forEach(id => {
                document.getElementById(id).addEventListener(
                    'change',
                    () => this.handleChartSettingChange()
                );
            });
            document.getElementById('show-button-text').addEventListener(
                'change',
                () => {
                    document.body.classList.toggle(
                        'button-text-hidden',
                        !document.getElementById('show-button-text').checked
                    );
                    this.persistFromControls();
                }
            );
            document.getElementById('theme-mode').addEventListener(
                'change',
                () => {
                    this.applyColorScheme(document.getElementById('theme-mode').value);
                    this.persistFromControls();
                }
            );
            document.getElementById('date-format').addEventListener(
                'change',
                () => this.handleChartSettingChange()
            );
            if (this.systemColorSchemeQuery) {
                const updateSystemColorScheme = () => {
                    if (document.getElementById('theme-mode').value === 'system') {
                        this.applyColorScheme('system');
                    }
                };
                if (typeof this.systemColorSchemeQuery.addEventListener === 'function') {
                    this.systemColorSchemeQuery.addEventListener(
                        'change',
                        updateSystemColorScheme
                    );
                } else if (typeof this.systemColorSchemeQuery.addListener === 'function') {
                    this.systemColorSchemeQuery.addListener(updateSystemColorScheme);
                }
            }

            const autoRefreshTimeInput = document.getElementById('auto-refresh-time');
            autoRefreshTimeInput.addEventListener(
                'change',
                () => this.handleAutoRefreshSettingChange()
            );
            autoRefreshTimeInput.addEventListener(
                'blur',
                () => this.handleAutoRefreshSettingChange()
            );
            document.getElementById('auto-refresh-units').addEventListener(
                'change',
                () => this.handleAutoRefreshSettingChange()
            );

            const rainChanceInput = document.getElementById('rain-chance-minimum');
            rainChanceInput.addEventListener(
                'change',
                () => this.handleChartSettingChange()
            );
            rainChanceInput.addEventListener(
                'blur',
                () => this.handleChartSettingChange()
            );
            this.forecast.scheduleAutoRefresh();
        }
    }

    SettingsController.STORAGE_KEY = SETTINGS_STORAGE_KEY;
    app.SettingsController = SettingsController;
})(window.MyWeather || (window.MyWeather = {}));
