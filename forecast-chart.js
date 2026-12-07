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
            const format = document.getElementById('date-format')?.value
                || 'weekday-short-month';
            const parsedDate = new Date(`${date}T12:00:00Z`);
            if (format === 'short-weekday-short-month') {
                return new Intl.DateTimeFormat('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    timeZone: 'UTC'
                }).format(parsedDate);
            }
            if (format === 'short-weekday-numeric') {
                const weekday = new Intl.DateTimeFormat('en-US', {
                    weekday: 'short',
                    timeZone: 'UTC'
                }).format(parsedDate);
                return `${weekday} ${parsedDate.getUTCMonth() + 1}/${parsedDate.getUTCDate()}`;
            }
            if (format === 'weekday-long-month') {
                const weekday = new Intl.DateTimeFormat('en-US', {
                    weekday: 'long',
                    timeZone: 'UTC'
                }).format(parsedDate);
                const month = new Intl.DateTimeFormat('en-US', {
                    month: 'long',
                    timeZone: 'UTC'
                }).format(parsedDate);
                return `${weekday} ${month} ${parsedDate.getUTCDate()}`;
            }
            return new Intl.DateTimeFormat('en-US', {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC'
            }).format(parsedDate);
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
         * Creates a small precipitation symbol using a uniform 24-by-24 viewBox.
         * @param {string} type Precipitation type.
         * @param {number} x Horizontal position.
         * @param {number} y Vertical position.
         * @returns {SVGElement} Inline precipitation icon.
         */
        function precipitationIcon(type, x, y) {
            const icon = svgElement('svg', {
                class: 'precipitation-type-icon',
                x,
                y,
                width: 18,
                height: 20,
                viewBox: '0 0 24 24',
                'aria-hidden': 'true',
                focusable: 'false'
            });
            const appendDroplet = transform => {
                const group = svgElement('g', transform ? { transform } : {});
                group.appendChild(svgElement('path', {
                    class: 'precipitation-icon-liquid',
                    d: 'M12 2.5C10 6 5.8 10.1 5.8 14.5a6.2 6.2 0 1 0 12.4 0C18.2 10.1 14 6 12 2.5Z'
                }));
                icon.appendChild(group);
            };
            const appendSnowflake = transform => {
                const group = svgElement('g', transform ? { transform } : {});
                group.appendChild(svgElement('path', {
                    class: 'precipitation-icon-frozen',
                    d: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M8.8 5.3 12 8.5l3.2-3.2M8.8 18.7 12 15.5l3.2 3.2'
                }));
                icon.appendChild(group);
            };

            if (type === 'rain') {
                appendDroplet('');
            } else if (type === 'snow') {
                appendSnowflake('');
            } else if (type === 'mix-snow') {
                appendSnowflake('translate(4 0) scale(.65)');
                appendDroplet('translate(7 13) scale(.42)');
            } else if (type === 'mix-rain') {
                appendDroplet('translate(3 0) scale(.62)');
                appendSnowflake('translate(7 13.5) scale(.42)');
            }

            return icon;
        }

        /**
         * Creates a compact precipitation icon for a card heading.
         * @param {'rain'|'snow'} type Precipitation type.
         * @returns {SVGElement} The matching precipitation icon.
         */
        function precipitationHeaderIcon(type) {
            const icon = precipitationIcon(type, 0, 0);
            icon.removeAttribute('x');
            icon.removeAttribute('y');
            icon.classList.add('precipitation-total-icon');
            icon.setAttribute('width', 14);
            icon.setAttribute('height', 14);
            return icon;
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
         * @param {object} sharedScales Optional shared axis bounds.
         * @param {object|null} currentWeather Current local time and temperature.
         * @returns {void}
         */
        function makeChart(day, chart, sharedScales, currentWeather) {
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
            const minimumPrecipitationChance = Number(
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
            const isCurrentDay = typeof currentWeather?.time === 'string'
                && currentWeather.time.slice(0, 10) === day.date;
            const currentMinute = isCurrentDay
                ? getMinuteOfDay(currentWeather.time)
                : NaN;
            const showCurrentMarker = isCurrentDay
                && Number.isFinite(currentMinute)
                && Number.isFinite(currentWeather.temperature)
                && currentMinute >= visibleStartMinute
                && currentMinute <= visibleEndMinute;

            const temperatures = finiteValues([
                ...hours.map(hour => hour.temperature),
                ...(showCurrentMarker ? [currentWeather.temperature] : [])
            ]);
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
                sharedScales.temperature
                    && 'All charts use the same temperature scale for the selected forecast duration.',
                sharedScales.wind
                    && 'All charts use the same wind speed scale for the selected forecast duration.',
                showHourLines && 'Light grey vertical lines mark each visible hour.',
                hasFreezeLine && 'A dashed blue horizontal line marks 32 degrees Fahrenheit.',
                showCurrentMarker
                    && `A vertical marker shows the current temperature of ${Math.round(currentWeather.temperature)} degrees at ${formatClock(currentWeather.time)}.`,
                minimumPrecipitationChance > 0
                    && hours.some(hour =>
                        Number.isFinite(hour.precipitation)
                        && hour.precipitation >= minimumPrecipitationChance
                        && hour.precipitationType
                    )
                    && 'Symbols appear above labeled precipitation chances. Mixed symbols place the predominant phase above the secondary phase.',
                labelAllTemperatures
                    ? 'Temperature values are labeled for each hour.'
                    : 'Labels mark daytime high and low temperatures and the nighttime low when nighttime hours are visible.',
                labelWindSpeedsDirections
                    && 'Wind speeds and direction arrows are labeled for each hour; a downward arrow indicates wind from the north.',
                minimumPrecipitationChance > 0
                    && `Precipitation chances of ${minimumPrecipitationChance} percent or higher are labeled near the bottom.`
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
            const precipitationIcons = [];
            const iconWidth = 18;
            const iconY = top + plotHeight - 37;
            hours.forEach((hour, index) => {
                if (!Number.isFinite(hour.precipitation)) return;
                const chance = Math.max(0, Math.min(100, hour.precipitation));
                const barHeight = chance / 100 * plotHeight;

                chart.appendChild(svgElement('rect', {
                    class: 'precipitation-bar',
                    x: xFor(index) - barWidth / 2,
                    y: top + plotHeight - barHeight,
                    width: barWidth,
                    height: barHeight,
                    opacity: '0.55',
                    'data-precipitation-type': hour.precipitationType || '',
                    'data-liquid-pct': Number.isFinite(hour.liquidPct) ? hour.liquidPct : '',
                    'data-frozen-pct': Number.isFinite(hour.frozenPct) ? hour.frozenPct : ''
                }));

                if (minimumPrecipitationChance > 0
                    && chance >= minimumPrecipitationChance) {
                    precipitationLabels.push(svgElement('text', {
                        class: 'precipitation-label',
                        x: xFor(index),
                        y: top + plotHeight - 5,
                        'text-anchor': 'middle'
                    }, `${Math.round(chance)}%`));
                    if (hour.precipitationType) {
                        precipitationIcons.push(precipitationIcon(
                            hour.precipitationType,
                            xFor(index) - iconWidth / 2,
                            iconY
                        ));
                    }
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
                    class: 'temperature-line',
                    d: linePath(hours.map(hour => hour.temperature), xFor, yForTemperature),
                    fill: 'none',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                }),
                svgElement('path', {
                    class: 'wind-line',
                    d: linePath(hours.map(hour => hour.wind), xFor, yForWind),
                    fill: 'none',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                })
            );

            if (Number.isFinite(sunriseMinute) && Number.isFinite(sunsetMinute)) {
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
                        class: 'chart-shade-stop',
                        'stop-opacity': shadeOpacity
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        class: 'chart-shade-stop',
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
                        class: 'chart-shade-stop',
                        'stop-opacity': '.01'
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        class: 'chart-shade-stop',
                        'stop-opacity': shadeOpacity
                    })
                );

                const definitions = svgElement('defs');
                definitions.append(dawnGradient, duskGradient);
                chart.appendChild(definitions);

                if (dawnStart > visibleStartMinute) {
                    chart.appendChild(svgElement('rect', {
                        class: 'chart-shade',
                        x: left,
                        y: top,
                        width: xAtMinute(dawnStart) - left,
                        height: plotHeight,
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
                        class: 'chart-shade',
                        x: xAtMinute(sunsetMinute),
                        y: top,
                        width: left + plotWidth - xAtMinute(sunsetMinute),
                        height: plotHeight,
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

            precipitationIcons.forEach(icon => chart.appendChild(icon));
            precipitationLabels.forEach(label => chart.appendChild(label));

            if (showCurrentMarker) {
                const x = xAtMinute(currentMinute);
                const y = yForTemperature(currentWeather.temperature);
                const textAnchor = x > width - right - 120 ? 'end' : 'start';
                const labelX = x + (textAnchor === 'start' ? 8 : -8);
                const temperatureLabelY = Math.max(
                    top + 32,
                    Math.min(top + plotHeight - 4, y - 8)
                );
                chart.append(
                    svgElement('line', {
                        class: 'current-time-line',
                        x1: x,
                        y1: top,
                        x2: x,
                        y2: top + plotHeight
                    }),
                    svgElement('circle', {
                        class: 'current-temperature-point',
                        cx: x,
                        cy: y,
                        r: 5
                    }),
                    svgElement('text', {
                        class: 'current-time-label',
                        x: labelX,
                        y: top + 14,
                        'text-anchor': textAnchor
                    }, `Now ${formatClock(currentWeather.time)}`),
                    svgElement('text', {
                        class: 'current-temperature-label',
                        x: labelX,
                        y: temperatureLabelY,
                        'text-anchor': textAnchor
                    }, `${Math.round(currentWeather.temperature)}°`)
                );
            }

            return chart;
        }

        /**
         * Rebuilds the forecast cards from normalized daily forecast data.
         * @param {object[]} days Normalized forecast days.
         * @param {object|null} currentWeather Current local time and temperature.
         * @param {(event: MouseEvent) => void} onRadarOpen Opens the radar panel.
         * @returns {void}
         */
        function renderForecast(days, currentWeather, onRadarOpen) {
            const cards = document.createDocumentFragment();
            const cardTemplate = document.getElementById('forecast-card-template');
            const sharedScales = { temperature: null, wind: null };
            const currentDate = typeof currentWeather?.time === 'string'
                ? currentWeather.time.slice(0, 10)
                : null;
            const currentTemperature = currentDate
                && days.some(day => day.date === currentDate)
                && Number.isFinite(currentWeather.temperature)
                ? [currentWeather.temperature]
                : [];
            const scaleTemperature = document.getElementById('scale-charts-temperature').checked;
            const scaleWind = document.getElementById('scale-charts-windspeed').checked;

            if (scaleTemperature) {
                const temperatures = finiteValues(
                    days.flatMap(day => day.hours.map(hour => hour.temperature))
                        .concat(currentTemperature)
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
                const radarButton = card.querySelector('.radar-preview-button');
                radarButton.classList.toggle('hidden', day !== days[0]);
                if (typeof onRadarOpen === 'function') {
                    radarButton.addEventListener('click', event => onRadarOpen(event));
                }
                const temperatures = finiteValues(day.hours.map(hour => hour.temperature));
                const highTemperature = temperatures.length ? Math.max(...temperatures) : null;
                const lowTemperature = temperatures.length ? Math.min(...temperatures) : null;
                card.querySelector('[data-temperature-high]').textContent =
                    highTemperature === null ? 'Unavailable' : `${Math.round(highTemperature)}°`;
                card.querySelector('[data-temperature-low]').textContent =
                    lowTemperature === null ? 'Unavailable' : `${Math.round(lowTemperature)}°`;

                const rainMillimeters = finiteValues(day.hours.map(hour =>
                    Number.isFinite(hour.rain) && Number.isFinite(hour.showers)
                        ? hour.rain + hour.showers
                        : NaN
                ));
                const snowCentimeters = finiteValues(day.hours.map(hour => hour.snowfall));
                const rainInches = rainMillimeters.length
                    ? rainMillimeters.reduce((sum, value) => sum + value, 0) / 25.4
                    : 0;
                const snowInches = snowCentimeters.length
                    ? snowCentimeters.reduce((sum, value) => sum + value, 0) / 2.54
                    : 0;
                const formatPrecipitationTotal = totalInches => {
                    if (!Number.isFinite(totalInches) || totalInches <= 0) return null;
                    if (totalInches < 0.05) return '< 0.05"';
                    const rounded = Math.round(totalInches / 0.05) * 0.05;
                    return `${rounded.toFixed(2)}"`;
                };
                const totals = [
                    { type: 'rain', inches: rainInches, label: formatPrecipitationTotal(rainInches) },
                    { type: 'snow', inches: snowInches, label: formatPrecipitationTotal(snowInches) }
                ].filter(total => total.inches > 0.025 && total.label)
                    .sort((left, right) => right.inches - left.inches);
                const precipitationTotals = card.querySelector('.precipitation-totals');
                totals.forEach(total => {
                    const item = document.createElement('span');
                    item.className = `precipitation-total precipitation-${total.type}`;
                    item.appendChild(precipitationHeaderIcon(total.type));
                    const text = document.createElement('span');
                    text.textContent = total.label;
                    item.appendChild(text);
                    precipitationTotals.appendChild(item);
                });

                card.querySelector('[data-sunrise]').textContent = formatClock(day.sunrise);
                card.querySelector('[data-sunset]').textContent = formatClock(day.sunset);
                card.querySelector('.chart-legend').classList.toggle(
                    'hidden',
                    document.getElementById('hide-legend').checked
                );
                makeChart(
                    day,
                    card.querySelector('[data-weather-chart]'),
                    sharedScales,
                    currentWeather
                );
                cards.appendChild(card);
            });

            document.getElementById('forecast').replaceChildren(cards);
        }


        app.ForecastChart = Object.freeze({ render: renderForecast });
})(window.MyWeather || (window.MyWeather = {}));
