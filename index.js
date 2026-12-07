/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_App
 *
 * Coordinates application startup, shared panel state, and feature wiring.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Split feature responsibilities into modules
 *
 * To Do
 *   None
 *
 ****************************************************************************/


        const {
            hasCoordinates,
            formatCoordinate,
            roundCoordinate,
        } = window.MyWeather.LocationUtils;

        let locationsController;
        const forecastController = new window.MyWeather.ForecastController({
            getSelectedLocation: () => locationsController?.selectedLocation ?? null,
            hasCoordinates,
            onRadarOpen: event => setRadarPanelOpen(true, event.currentTarget)
        });
        const radarController = new window.MyWeather.RadarController({
            getSelectedLocation: () => locationsController?.selectedLocation ?? null
        });
        const settingsController = new window.MyWeather.SettingsController({
            forecast: forecastController,
            setSettingsPanelOpen: open => setSettingsPanelOpen(open)
        });
        const mapController = new window.MyWeather.LocationMap({
            getSelectedLocation: () => locationsController?.selectedLocation ?? null,
            hasCoordinates,
            roundCoordinate,
            formatCoordinate,
            showError: error => locationsController?.showError(error)
        });
        locationsController = new window.MyWeather.LocationsController({
            store: new window.MyWeather.LocationStore(),
            forecast: forecastController,
            map: mapController,
            setPanelOpen: open => setLocationManagerOpen(open)
        });
        const settingsTransferController = new window.MyWeather.SettingsTransferController({
            settings: settingsController,
            locations: locationsController,
            setSharePanelOpen: open => setTransferPanelOpen(open)
        });
        let panelToReopen = null;
        let locationManagerMapState = null;
        let radarReturnButton = null;
        const panelButtons = [
            ['settings-toggle', 'settings-panel'],
            ['locations-panel-toggle', 'location-manager'],
            ['share-panel-toggle', 'transfer-panel']
        ];

        /** Updates the mutually exclusive state of the panel toolbar buttons. */
        function updatePanelToolbar() {
            panelButtons.forEach(([buttonId, panelId]) => {
                const button = document.getElementById(buttonId);
                const open = !document.getElementById(panelId).classList.contains('hidden');
                button.classList.toggle('is-selected', open);
                button.setAttribute('aria-expanded', String(open));
                button.setAttribute('aria-pressed', String(open));
            });
        }

        /** Switches between the daily forecast cards and the radar preview. */
        function setRadarPanelOpen(open, returnButton = document.activeElement) {
            const forecast = document.getElementById('forecast');
            const panel = document.getElementById('radar-panel');
            if (open) {
                radarReturnButton = returnButton;
                forecast.classList.add('hidden');
                panel.classList.remove('hidden');
                radarController.start();
                document.getElementById('radar-heading').focus();
                return;
            }

            radarController.stop();
            panel.classList.add('hidden');
            forecast.classList.remove('hidden');
            if (radarReturnButton instanceof HTMLElement && radarReturnButton.isConnected) {
                radarReturnButton.focus();
            }
            radarReturnButton = null;
        }
 
        /** @returns {boolean} Whether the locations panel is visible. */
        function isLocationManagerOpen() {
            return !document.getElementById('location-manager').classList.contains('hidden');
        }

        /** Saves map visibility and viewport before hiding locations. */
        function captureLocationManagerMapState() {
            locationManagerMapState = mapController.captureViewState();
        }

        /** Displays the locations panel and restores its map view if needed. */
        function showLocationManager() {
            if (locationsController.state) locationsController.render();
            document.getElementById('location-manager').classList.remove('hidden');
            document.getElementById('dashboard-content').classList.add('hidden');
            document.getElementById('location-toggle').setAttribute('aria-expanded', 'true');
            updatePanelToolbar();
            if (locationManagerMapState?.visible) {
                const formLocation = locationsController.getLocationFormDraft();
                mapController.setVisible(
                    true,
                    formLocation || locationsController.selectedLocation,
                    formLocation ? null : locationManagerMapState
                );
                if (!document.getElementById('map-panel').classList.contains('hidden')) {
                    locationManagerMapState = null;
                }
            }
            document.getElementById('locations-heading').focus();
        }

        /** Hides the locations panel after capturing its map view. */
        function hideLocationManager() {
            captureLocationManagerMapState();
            mapController.setVisible(false);
            document.getElementById('location-manager').classList.add('hidden');
            document.getElementById('dashboard-content').classList.remove('hidden');
            document.getElementById('location-toggle').setAttribute('aria-expanded', 'false');
            updatePanelToolbar();
        }

        /** @returns {boolean} Whether the settings panel is visible. */
        function isSettingsPanelOpen() {
            return !document.getElementById('settings-panel').classList.contains('hidden');
        }

        /** Displays the settings panel and focuses its first control. */
        function showSettingsPanel() {
            const panel = document.getElementById('settings-panel');
            panel.classList.remove('hidden');
            updatePanelToolbar();
            panel.querySelector('.settings-groups input, .settings-groups select').focus();
        }

        /** Hides the settings panel and returns focus to its toggle. */
        function hideSettingsPanel() {
            document.getElementById('settings-panel').classList.add('hidden');
            updatePanelToolbar();
            document.getElementById('settings-toggle').focus();
        }

        /** @returns {boolean} Whether the share panel is visible. */
        function isTransferPanelOpen() {
            return !document.getElementById('transfer-panel').classList.contains('hidden');
        }

        /** Displays the share panel and refreshes its current location choices. */
        function showTransferPanel() {
            document.getElementById('transfer-panel').classList.remove('hidden');
            document.getElementById('dashboard-content').classList.add('hidden');
            updatePanelToolbar();
            settingsTransferController.refreshLocationOptions();
            document.getElementById('transfer-heading').focus();
        }

        /** Hides the share panel and returns focus to its toolbar button. */
        function hideTransferPanel() {
            document.getElementById('transfer-panel').classList.add('hidden');
            document.getElementById('dashboard-content').classList.remove('hidden');
            updatePanelToolbar();
            document.getElementById('share-panel-toggle').focus();
        }

        /**
         * Opens or closes the locations panel while coordinating other panels.
         * @param {boolean} open Desired panel visibility.
         * @returns {void}
         */
        function setLocationManagerOpen(open) {
            if (!open && (!locationsController.selectedLocation || !hasCoordinates(locationsController.selectedLocation))) {
                open = true;
            }
            if (open === isLocationManagerOpen()) return;

            if (open) {
                if (isSettingsPanelOpen()) {
                    panelToReopen = 'settings';
                    hideSettingsPanel();
                } else if (isTransferPanelOpen()) {
                    panelToReopen = 'share';
                    hideTransferPanel();
                } else {
                    panelToReopen = null;
                }
                showLocationManager();
                return;
            }

            hideLocationManager();
            const panelToRestore = panelToReopen;
            panelToReopen = null;
            if (panelToRestore === 'settings') {
                showSettingsPanel();
            } else if (panelToRestore === 'share') {
                showTransferPanel();
            } else {
                document.getElementById('location-toggle').focus();
            }
        }

        /**
         * Opens or closes the settings panel while coordinating other panels.
         * @param {boolean} open Desired panel visibility.
         * @returns {void}
         */
        function setSettingsPanelOpen(open) {
            if (open) {
                if (isSettingsPanelOpen()) return;
                if (isLocationManagerOpen()) {
                    panelToReopen = 'locations';
                    hideLocationManager();
                } else if (isTransferPanelOpen()) {
                    panelToReopen = 'share';
                    hideTransferPanel();
                } else {
                    panelToReopen = null;
                }
                showSettingsPanel();
                return;
            }

            if (!isSettingsPanelOpen()) return;
            hideSettingsPanel();
            const panelToRestore = panelToReopen;
            panelToReopen = null;
            if (panelToRestore === 'locations') showLocationManager();
            else if (panelToRestore === 'share') showTransferPanel();
        }

        /**
         * Opens or closes the share panel while coordinating settings and locations.
         * @param {boolean} open Desired panel visibility.
         * @returns {void}
         */
        function setTransferPanelOpen(open) {
            if (open) {
                if (isTransferPanelOpen()) return;
                if (isLocationManagerOpen()) {
                    panelToReopen = 'locations';
                    hideLocationManager();
                } else if (isSettingsPanelOpen()) {
                    panelToReopen = 'settings';
                    hideSettingsPanel();
                } else {
                    panelToReopen = null;
                }
                showTransferPanel();
                return;
            }

            if (!isTransferPanelOpen()) return;
            hideTransferPanel();
            const panelToRestore = panelToReopen;
            panelToReopen = null;
            if (panelToRestore === 'locations') showLocationManager();
            else if (panelToRestore === 'settings') showSettingsPanel();
        }

        document.getElementById('map-toggle').addEventListener('click', () => {
            const panel = document.getElementById('map-panel');
            const shouldShow = panel.classList.contains('hidden');
            const formLocation = shouldShow
                ? locationsController.getLocationFormDraft()
                : null;
            mapController.setVisible(
                shouldShow,
                formLocation || locationsController.selectedLocation,
                shouldShow && !formLocation ? locationManagerMapState : null
            );
            if (shouldShow && !panel.classList.contains('hidden')) {
                locationManagerMapState = null;
            }
        });

        document.getElementById('location-toggle').addEventListener('click', () => {
            const manager = document.getElementById('location-manager');
            setLocationManagerOpen(manager.classList.contains('hidden'));
        });

        document.getElementById('settings-toggle').addEventListener('click', () => {
            const panel = document.getElementById('settings-panel');
            setSettingsPanelOpen(panel.classList.contains('hidden'));
        });
        document.getElementById('locations-panel-toggle').addEventListener('click', () => {
            setLocationManagerOpen(!isLocationManagerOpen());
        });
        document.getElementById('share-panel-toggle').addEventListener('click', () => {
            setTransferPanelOpen(!isTransferPanelOpen());
        });

        document.getElementById('settings-close').addEventListener('click', () => {
            setSettingsPanelOpen(false);
        });

        document.getElementById('location-done').addEventListener('click', () => {
            setLocationManagerOpen(false);
        });
        document.getElementById('transfer-close').addEventListener('click', () => {
            setTransferPanelOpen(false);
        });
        document.getElementById('radar-done').addEventListener('click', () => {
            setRadarPanelOpen(false);
        });

        document.getElementById('refresh-button').addEventListener('click', () => forecastController.update());
        document.getElementById('refresh-data-button').addEventListener('click', () => forecastController.update());
        settingsController.initialize();
        locationsController.initialize();
        settingsTransferController.initialize();
