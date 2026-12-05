/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_ForecastChart
 *
 * Renders the dashboard's forecast cards and SVG weather charts.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Extracted chart rendering from index.js
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
        const SVG_NS = 'http://www.w3.org/2000/svg';

        /**
         * Formats a calendar date supplied in the location's local time.
         * @param {string} date ISO date string.
         * @returns {string} Localized date label.
         */
        function formatDate(date) {
            return new Intl.DateTimeFormat('en-US', {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC'
            }).format(new Date(`${date}T12:00:00Z`));
        }

        /**
         * Formats the local clock portion without converting it to the browser's time zone.
         * @param {string} dateTime ISO date-time string.
         * @returns {string} Localized clock label or an unavailable marker.
         */
        function formatClock(dateTime) {
            const clock = dateTime?.split('T')[1];
            if (!clock) return 'Unavailable';

            const [hour, minute] = clock.split(':').map(Number);
            if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 'Unavailable';

            return new Intl.DateTimeFormat('en-US', {
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'UTC'
            }).format(new Date(Date.UTC(2020, 0, 1, hour, minute)));
        }

        /**
         * Formats an hour label, adding A for AM and P for PM at midnight, the start hour and noon.
         * @param {number} hour Hour of day in 24-hour time.
         * @param {number} startHour First displayed hour.
         * @returns {string} Chart axis label.
         */
        function formatHour(hour, startHour) {
            const displayHour = hour % 12 || 12;
            return `${displayHour} ${(displayHour == 12 || hour == startHour) ? hour >= 12 ? 'P' : 'A' : ''}`;
        }

        /**
         * Creates an SVG element with the supplied attributes and optional text.
         * @param {string} name SVG element name.
         * @param {Record<string, string|number>} [attributes={}] SVG attributes.
         * @param {string} [text=''] Text content.
         * @returns {SVGElement} The created SVG element.
         */
        function svgElement(name, attributes = {}, text = '') {
            const element = document.createElementNS(SVG_NS, name);
            Object.entries(attributes).forEach(([key, value]) => {
                element.setAttribute(key, value);
            });
            if (text) element.textContent = text;
            return element;
        }

        /**
         * Filters a numeric series to finite values.
         * @param {number[]} values Values that may include non-finite numbers.
         * @returns {number[]} Finite values.
         */
        function finiteValues(values) {
            return values.filter(Number.isFinite);
        }

        /**
         * Builds an SVG path while breaking lines at missing data points.
         * @param {number[]} values Series values.
         * @param {(index: number) => number} xFor X-coordinate mapper.
         * @param {(value: number) => number} yFor Y-coordinate mapper.
         * @returns {string} SVG path data.
         */
        function linePath(values, xFor, yFor) {
            let path = '';
            let continuing = false;

            values.forEach((value, index) => {
                if (!Number.isFinite(value)) {
                    continuing = false;
                    return;
                }
                path += `${continuing ? ' L' : ' M'} ${xFor(index).toFixed(2)} ${yFor(value).toFixed(2)}`;
                continuing = true;
            });

            return path;
        }

        /**
         * Draws one day's weather series, axes, labels, and markers.
         * @param {object} day Normalized day forecast.
         * @param {SVGElement} chart Target SVG element.
         * @param {object} sharedScales Optional weekly axis bounds.
         * @returns {void}
         */
        function makeChart(day, chart, sharedScales) {
            const width = 1000;
            const height = 300;
            const left = 74;
            const right = 68;
            const top = 24;
            const bottom = 48;
            const plotWidth = width - left - right;
            const plotHeight = height - top - bottom;
            const showFreezeLine = document.getElementById('show-freeze-line').checked;
            const showHourLines = document.getElementById('show-hour-lines').checked;
            const labelAllTemperatures = document.getElementById('label-all-temperatures').checked;
            const labelWindSpeedsDirections =
                document.getElementById('label-wind-speeds-directions').checked;
            const minimumRainChance = Number(
                document.getElementById('rain-chance-minimum').value
            );
            const getMinuteOfDay = dateTime => {
                const clock = dateTime?.split('T')[1];
                if (!clock) return NaN;

                const [hour, minute] = clock.split(':').map(Number);
                return Number.isFinite(hour) && Number.isFinite(minute)
                    ? hour * 60 + minute
                    : NaN;
            };
            const sunriseMinute = getMinuteOfDay(day.sunrise);
            const sunsetMinute = getMinuteOfDay(day.sunset);
            const twilightBufferMinutes = 30;
            const daytimeStart = Math.max(0, sunriseMinute - twilightBufferMinutes);
            const daytimeEnd = Math.min(1440, sunsetMinute + twilightBufferMinutes);
            const daylightHours = day.hours.filter(hour => {
                const minute = getMinuteOfDay(hour.time);
                return Number.isFinite(minute)
                    && minute >= daytimeStart
                    && minute <= daytimeEnd;
            });
            const showDaylightRange = document.getElementById('show-daylight-only').checked
                && Number.isFinite(daytimeStart)
                && Number.isFinite(daytimeEnd)
                && daytimeEnd > daytimeStart
                && daylightHours.length > 0;
            const hours = showDaylightRange ? daylightHours : day.hours;
            const visibleStartMinute = showDaylightRange ? daytimeStart : 0;
            const visibleEndMinute = showDaylightRange ? daytimeEnd : 1440;
            const count = hours.length;

            const temperatures = finiteValues(hours.map(hour => hour.temperature));
            const winds = finiteValues(hours.map(hour => hour.wind));

            let temperatureMin = temperatures.length
                ? Math.floor(Math.min(...temperatures) / 5) * 5 : 0;
            let temperatureMax = temperatures.length
                ? Math.ceil(Math.max(...temperatures) / 5) * 5 : 10;
            if (temperatureMin === temperatureMax) {
                temperatureMin -= 5;
                temperatureMax += 5;
            }
            if (sharedScales.temperature) {
                temperatureMin = sharedScales.temperature.minimum;
                temperatureMax = sharedScales.temperature.maximum;
            }

            let windMin = 0;
            const windMax = Math.max(5, Math.ceil(
                (winds.length ? Math.max(...winds) : 5) / 5
            ) * 5);
            let chartWindMax = windMax;
            if (sharedScales.wind) {
                windMin = sharedScales.wind.minimum;
                chartWindMax = sharedScales.wind.maximum;
            }
            const hasFreezeLine = showFreezeLine
                && temperatureMin <= 32
                && temperatureMax >= 32;

            const xFor = index =>
                left + (getMinuteOfDay(hours[index].time) - visibleStartMinute)
                    / (visibleEndMinute - visibleStartMinute) * plotWidth;
            const xAtMinute = minute =>
                left + (Math.max(visibleStartMinute, Math.min(visibleEndMinute, minute))
                    - visibleStartMinute) / (visibleEndMinute - visibleStartMinute) * plotWidth;
            const yForTemperature = value =>
                top + (temperatureMax - value) / (temperatureMax - temperatureMin) * plotHeight;
            const yForWind = value =>
                top + (chartWindMax - value) / (chartWindMax - windMin) * plotHeight;

            chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
            chart.setAttribute('role', 'img');
            chart.setAttribute(
                'aria-labelledby',
                `${day.date}-chart-title ${day.date}-chart-description`
            );

            const chartDescription = [
                'Orange line: temperature in Fahrenheit, left axis. Blue line: wind speed in miles per hour, right axis. Blue bars: precipitation probability.',
                sharedScales.temperature && 'All charts use the same weekly temperature scale.',
                sharedScales.wind && 'All charts use the same weekly wind speed scale.',
                showHourLines && 'Light grey vertical lines mark each visible hour.',
                hasFreezeLine && 'A dashed blue horizontal line marks 32 degrees Fahrenheit.',
                labelAllTemperatures
                    ? 'Temperature values are labeled for each hour.'
                    : 'Labels mark daytime high and low temperatures and the nighttime low when nighttime hours are visible.',
                labelWindSpeedsDirections
                    && 'Wind speeds and direction arrows are labeled for each hour; a downward arrow indicates wind from the north.',
                minimumRainChance > 0
                    && `Precipitation chances of ${minimumRainChance} percent or higher are labeled near the bottom.`
            ].filter(Boolean).join(' ');

            chart.append(
                svgElement('title', { id: `${day.date}-chart-title` },
                    `${formatDate(day.date)} hourly weather`),
                svgElement('desc', { id: `${day.date}-chart-description` },
                    chartDescription)
            );

            for (let tick = 0; tick <= 4; tick++) {
                const fraction = tick / 4;
                const y = top + fraction * plotHeight;
                const temperature = Math.round(
                    temperatureMax - fraction * (temperatureMax - temperatureMin)
                );
                const wind = Math.round(chartWindMax - fraction * (chartWindMax - windMin));

                chart.append(
                    svgElement('line', {
                        class: 'grid-line',
                        x1: left, y1: y, x2: width - right, y2: y
                    }),
                    svgElement('text', {
                        x: left - 10, y: y + 4, 'text-anchor': 'end'
                    }, `${temperature}°`),
                    svgElement('text', {
                        x: width - right + 10, y: y + 4, 'text-anchor': 'start'
                    }, `${wind}`)
                );
            }

            const startHour = Math.ceil(visibleStartMinute / 60);
            const endHour = Math.min(23, Math.floor(visibleEndMinute / 60));
            if (showHourLines) {
                for (let hour = startHour; hour <= endHour; hour++) {
                    const x = xAtMinute(hour * 60);
                    chart.appendChild(svgElement('line', {
                        class: 'hour-line',
                        x1: x,
                        y1: top,
                        x2: x,
                        y2: top + plotHeight
                    }));
                }
            }

            // Draw precipitation first so the temperature and wind lines remain visible above it.
            const barWidth = Math.max(1, plotWidth / count * 0.58);
            const precipitationLabels = [];
            hours.forEach((hour, index) => {
                if (!Number.isFinite(hour.precipitation)) return;
                const chance = Math.max(0, Math.min(100, hour.precipitation));
                const barHeight = chance / 100 * plotHeight;

                chart.appendChild(svgElement('rect', {
                    x: xFor(index) - barWidth / 2,
                    y: top + plotHeight - barHeight,
                    width: barWidth,
                    height: barHeight,
                    fill: '#7dd3fc',
                    opacity: '0.55'
                }));

                if (minimumRainChance > 0 && chance >= minimumRainChance) {
                    precipitationLabels.push(svgElement('text', {
                        class: 'precipitation-label',
                        x: xFor(index),
                        y: top + plotHeight - 5,
                        'text-anchor': 'middle'
                    }, `${Math.round(chance)}%`));
                }
            });

            if (hasFreezeLine) {
                const y = yForTemperature(32);
                chart.appendChild(svgElement('line', {
                    class: 'freeze-line',
                    x1: left,
                    y1: y,
                    x2: width - right,
                    y2: y
                }));
            }

            chart.append(
                svgElement('line', {
                    class: 'axis-line',
                    x1: left, y1: top, x2: left, y2: top + plotHeight
                }),
                svgElement('line', {
                    class: 'axis-line',
                    x1: width - right, y1: top, x2: width - right, y2: top + plotHeight
                }),
                svgElement('text', {
                    class: 'axis-title temperature-axis-title',
                    x: 14,
                    y: top + plotHeight / 2,
                    transform: `rotate(-90 14 ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Temperature (°F)'),
                svgElement('text', {
                    class: 'axis-title wind-axis-title',
                    x: width - 12,
                    y: top + plotHeight / 2,
                    transform: `rotate(90 ${width - 12} ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Wind (mph)')
            );

            for (let hour = startHour; hour <= endHour; hour++) {
                chart.appendChild(svgElement('text', {
                    x: xAtMinute(hour * 60),
                    y: height - 14,
                    'text-anchor': 'middle'
                }, formatHour(hour, startHour)));
            };

            chart.append(
                svgElement('path', {
                    d: linePath(hours.map(hour => hour.temperature), xFor, yForTemperature),
                    fill: 'none',
                    stroke: '#ea580c',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                }),
                svgElement('path', {
                    d: linePath(hours.map(hour => hour.wind), xFor, yForWind),
                    fill: 'none',
                    stroke: '#0369a1',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                })
            );

            if (Number.isFinite(sunriseMinute) && Number.isFinite(sunsetMinute)) {
                const shadeColor = '#64748b';
                const shadeOpacity = '0.42';
                const dawnStart = Math.max(0, sunriseMinute - twilightBufferMinutes);
                const duskStart = Math.max(0, sunsetMinute - twilightBufferMinutes);
                const dawnId = `dawn-${day.date}`;
                const duskId = `dusk-${day.date}`;

                const dawnGradient = svgElement('linearGradient', {
                    id: dawnId,
                    gradientUnits: 'userSpaceOnUse',
                    x1: xAtMinute(dawnStart),
                    y1: top,
                    x2: xAtMinute(sunriseMinute),
                    y2: top
                });
                dawnGradient.append(
                    svgElement('stop', {
                        offset: '0%',
                        'stop-color': shadeColor,
                        'stop-opacity': shadeOpacity
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        'stop-color': shadeColor,
                        'stop-opacity': '.01'
                    })
                );

                const duskGradient = svgElement('linearGradient', {
                    id: duskId,
                    gradientUnits: 'userSpaceOnUse',
                    x1: xAtMinute(duskStart),
                    y1: top,
                    x2: xAtMinute(sunsetMinute),
                    y2: top
                });
                duskGradient.append(
                    svgElement('stop', {
                        offset: '0%',
                        'stop-color': shadeColor,
                        'stop-opacity': '.01'
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        'stop-color': shadeColor,
                        'stop-opacity': shadeOpacity
                    })
                );

                const definitions = svgElement('defs');
                definitions.append(dawnGradient, duskGradient);
                chart.appendChild(definitions);

                if (dawnStart > visibleStartMinute) {
                    chart.appendChild(svgElement('rect', {
                        x: left,
                        y: top,
                        width: xAtMinute(dawnStart) - left,
                        height: plotHeight,
                        fill: shadeColor,
                        opacity: shadeOpacity
                    }));
                }

                if (sunriseMinute > dawnStart) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(dawnStart),
                        y: top,
                        width: xAtMinute(sunriseMinute) - xAtMinute(dawnStart),
                        height: plotHeight,
                        fill: `url(#${dawnId})`
                    }));
                }

                if (sunsetMinute > duskStart) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(duskStart),
                        y: top,
                        width: xAtMinute(sunsetMinute) - xAtMinute(duskStart),
                        height: plotHeight,
                        fill: `url(#${duskId})`
                    }));
                }

                if (sunsetMinute < 1440) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(sunsetMinute),
                        y: top,
                        width: left + plotWidth - xAtMinute(sunsetMinute),
                        height: plotHeight,
                        fill: shadeColor,
                        opacity: shadeOpacity
                    }));
                }
            }

            const temperaturePoints = hours
                .map((hour, index) => ({
                    index,
                    time: getMinuteOfDay(hour.time),
                    temperature: hour.temperature
                }))
                .filter(point =>
                    Number.isFinite(point.temperature)
                    && Number.isFinite(point.time)
                );

            const daytimeTemperatures = temperaturePoints.filter(point =>
                point.time >= daytimeStart && point.time <= daytimeEnd
            );
            const nighttimeTemperatures = temperaturePoints.filter(point =>
                point.time < daytimeStart || point.time > daytimeEnd
            );
            const appendTemperatureExtreme = (label, point, offsetX = 0) => {
                const x = xFor(point.index);
                const y = yForTemperature(point.temperature);
                chart.append(
                    svgElement('circle', {
                        class: 'extreme-point',
                        cx: x,
                        cy: y,
                        r: 4
                    }),
                    svgElement('text', {
                        class: 'point-label',
                        x: x + offsetX,
                        y: Math.max(top + 14, y - 10),
                        'text-anchor': offsetX === 0 ? 'middle' : (offsetX > 0 ? 'start' : 'end')
                    }, `${label} ${Math.round(point.temperature)}°`)
                );
            };

            if (labelAllTemperatures) {
                temperaturePoints.forEach(point => {
                    const x = xFor(point.index);
                    const y = Math.max(top + 14, yForTemperature(point.temperature) - 8);
                    chart.appendChild(svgElement('text', {
                        class: 'temperature-value-label',
                        x,
                        y,
                        'text-anchor': 'middle'
                    }, `${Math.round(point.temperature)}°`));
                });
            } else {
                if (daytimeTemperatures.length) {
                    const high = daytimeTemperatures.reduce((best, point) =>
                        point.temperature > best.temperature ? point : best
                    );
                    const low = daytimeTemperatures.reduce((best, point) =>
                        point.temperature < best.temperature ? point : best
                    );
                    const samePoint = high.index === low.index;

                    appendTemperatureExtreme('H', high, samePoint ? 18 : 0);
                    appendTemperatureExtreme('L', low, samePoint ? -18 : 0);
                }

                if (!showDaylightRange && nighttimeTemperatures.length) {
                    const low = nighttimeTemperatures.reduce((best, point) =>
                        point.temperature < best.temperature ? point : best
                    );
                    appendTemperatureExtreme('L', low);
                }
            }

            if (labelWindSpeedsDirections) {
                hours.forEach((hour, index) => {
                    if (!Number.isFinite(hour.wind)) return;

                    const x = xFor(index);
                    const y = yForWind(hour.wind);
                    chart.appendChild(svgElement('text', {
                        class: 'wind-speed-label',
                        x,
                        y: Math.min(top + plotHeight - 2, y + 14),
                        'text-anchor': 'middle'
                    }, `${Math.round(hour.wind)}`));

                    if (Number.isFinite(hour.windDirection)) {
                        const arrowY = Math.max(top + 10, y - 12);
                        const direction = ((hour.windDirection % 360) + 360) % 360;
                        chart.appendChild(svgElement('text', {
                            class: 'wind-direction-arrow',
                            x,
                            y: arrowY,
                            transform: `rotate(${direction} ${x} ${arrowY})`,
                            'text-anchor': 'middle'
                        }, '↓'));
                    }
                });
            }

            precipitationLabels.forEach(label => chart.appendChild(label));

            return chart;
        }

        /**
         * Rebuilds the forecast cards from normalized daily forecast data.
         * @param {object[]} days Normalized forecast days.
         * @returns {void}
         */
        function renderForecast(days) {
            const cards = document.createDocumentFragment();
            const cardTemplate = document.getElementById('forecast-card-template');
            const sharedScales = { temperature: null, wind: null };
            const scaleTemperature = document.getElementById('scale-charts-temperature').checked;
            const scaleWind = document.getElementById('scale-charts-windspeed').checked;

            if (scaleTemperature) {
                const temperatures = finiteValues(
                    days.flatMap(day => day.hours.map(hour => hour.temperature))
                );
                if (temperatures.length) {
                    let minimum = Math.floor(Math.min(...temperatures) / 5) * 5;
                    let maximum = Math.ceil(Math.max(...temperatures) / 5) * 5;
                    if (minimum === maximum) {
                        minimum -= 5;
                        maximum += 5;
                    }
                    sharedScales.temperature = { minimum, maximum };
                }
            }

            if (scaleWind) {
                const winds = finiteValues(
                    days.flatMap(day => day.hours.map(hour => hour.wind))
                );
                if (winds.length) {
                    let minimum = Math.min(...winds);
                    let maximum = Math.max(...winds);
                    if (minimum === maximum) {
                        minimum = 0;
                        maximum = Math.max(5, Math.ceil(maximum / 5) * 5);
                    }
                    sharedScales.wind = { minimum, maximum };
                }
            }

            days.forEach(day => {
                const card = cardTemplate.content.firstElementChild.cloneNode(true);
                card.querySelector('[data-day-title]').textContent = formatDate(day.date);
                card.querySelector('[data-sunrise]').textContent = formatClock(day.sunrise);
                card.querySelector('[data-sunset]').textContent = formatClock(day.sunset);
                card.querySelector('.chart-legend').classList.toggle(
                    'hidden',
                    document.getElementById('hide-legend').checked
                );
                makeChart(day, card.querySelector('[data-weather-chart]'), sharedScales);
                cards.appendChild(card);
            });

            document.getElementById('forecast').replaceChildren(cards);
        }


        app.ForecastChart = Object.freeze({ render: renderForecast });
})(window.MyWeather || (window.MyWeather = {}));
