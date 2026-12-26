import { motion } from 'framer-motion';
import { Droplets, X } from 'lucide-react';
import { getWeatherIcon, type ForecastDay } from '../../hooks/useWeather';
import { dateLocale } from '../../i18n';
import { formatForecastDayLabel } from '../../weatherForecast';
import type { WidgetTipAttrs } from './NotchMainRow';

const PANEL_EXIT = { opacity: 0, transition: { duration: 0.09, ease: 'easeOut' as const } };

interface NotchWeatherForecastProps {
  t: (key: string) => string;
  forecast: ForecastDay[];
  cityName: string;
  weatherCondition: string;
  tempUnit: string;
  tip: (text?: string) => WidgetTipAttrs;
  onClose: () => void;
}

export function NotchWeatherForecast({
  t,
  forecast,
  cityName,
  weatherCondition,
  tempUnit,
  tip,
  onClose,
}: NotchWeatherForecastProps) {
  const locale = dateLocale();
  const unitSuffix = tempUnit === 'fahrenheit' ? '°F' : '°';

  const conditionLabel = (condition: string) => {
    const key = `weather.condition.${condition.toLowerCase().replace(/ /g, '')}`;
    const label = t(key);
    return label === key ? condition : label;
  };

  const currentCond = weatherCondition ? conditionLabel(weatherCondition) : '';
  const heading = cityName && currentCond
    ? `${cityName} · ${currentCond}`
    : cityName || currentCond || t('weather.forecast');

  return (
    <motion.div
      key="notch-weather-forecast"
      className="weather-forecast"
      role="region"
      aria-label={t('weather.forecast')}
      onClick={(e) => e.stopPropagation()}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={PANEL_EXIT}
      transition={{ duration: 0.14, ease: 'easeOut' }}
    >
      <div className="weather-forecast-header">
        <span className="weather-forecast-title">{heading}</span>
        <button
          type="button"
          className="weather-forecast-close"
          aria-label={t('weather.closeForecast')}
          onClick={onClose}
        >
          <X size={12} strokeWidth={2.2} />
        </button>
      </div>

      {forecast.length === 0 ? (
        <div className="weather-forecast-empty">{t('weather.forecastUnavailable')}</div>
      ) : (
        <div className="weather-forecast-grid">
          {forecast.map((day, idx) => {
            const Icon = getWeatherIcon(day.condition, true);
            const dayName = formatForecastDayLabel(day.date, idx, locale, t('weather.today'));
            const cond = conditionLabel(day.condition);
            const precipText =
              day.precipChance !== null && day.precipChance >= 20
                ? `${day.precipChance}%`
                : null;
            const tooltip = precipText
              ? `${dayName} · ${cond} · ${t('weather.precipChance')} ${precipText}`
              : `${dayName} · ${cond}`;

            return (
              <div
                key={day.date}
                className={`weather-day${idx === 0 ? ' weather-day--today' : ''}`}
                {...tip(tooltip)}
              >
                <span className="weather-day-name">{dayName}</span>
                <Icon size={16} strokeWidth={2} className="weather-day-icon" />
                <div className="weather-day-temps">
                  <span className="weather-day-high">
                    {day.high}
                    {unitSuffix}
                  </span>
                  <span className="weather-day-low">
                    {day.low}°
                  </span>
                </div>
                <span className="weather-day-precip" aria-hidden={!precipText}>
                  {precipText ? (
                    <>
                      <Droplets size={9} strokeWidth={2.2} />
                      <span>{precipText}</span>
                    </>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
