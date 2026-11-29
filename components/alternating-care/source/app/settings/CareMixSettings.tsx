'use client';

import { mixedCareBackground } from '@components/Calendar/careStripes';
import {
  CAREGIVER_BACKGROUNDS,
  caregiverBackground,
} from '@utils/caregiverColors';
import { colorBlueGreen700 } from '@utils/color';
import { useCaregiverColors, useCaregivers } from '@utils/useCaregiverColors';
import {
  CARE_MIX_MODES,
  CARE_STRIPE_DIRECTIONS,
  CareMixMode,
  CareStripeDirection,
  useCareMixMode,
} from '@utils/useCareMixMode';
import { Blend } from 'lucide-react';
import { useMemo } from 'react';
import styles from './settings.module.scss';

interface CareMixSettingsProps {
  isEnglish: boolean;
}

export function CareMixSettings({ isEnglish }: CareMixSettingsProps) {
  const { mix, setMode, setDirection } = useCareMixMode();
  const caregivers = useCaregivers();
  const caregiverColors = useCaregiverColors();

  // Preview with the user's own caregiver colours (self first).
  const sampleColors = useMemo(() => {
    const self = caregivers.find((item) => item.subjectId.startsWith('self:'));
    const others = caregivers
      .filter((item) => !item.subjectId.startsWith('self:'))
      .map((item) => caregiverBackground(item.subjectId, caregiverColors));
    const fallback = CAREGIVER_BACKGROUNDS.filter(
      (color) => !others.includes(color)
    );
    return [
      (self && caregiverColors[self.subjectId]) ?? colorBlueGreen700,
      ...others,
      ...fallback,
    ].slice(0, 3);
  }, [caregivers, caregiverColors]);

  const copy: Record<CareMixMode, { title: string; description: string }> = {
    stripes: {
      title: isEnglish ? 'Stripes' : 'Paski',
      description: isEnglish
        ? 'Interleaved diagonal stripes, one per caregiver.'
        : 'Przeplatane ukośne paski, po jednym na opiekuna.',
    },
    average: {
      title: isEnglish ? 'Average colour' : 'Uśrednienie koloru',
      description: isEnglish
        ? 'One solid colour blended from all caregivers.'
        : 'Jeden pełny kolor, wymieszany z kolorów opiekunów.',
    },
    split: {
      title: isEnglish ? 'Split' : 'Podział',
      description: isEnglish
        ? 'The day is cut diagonally into equal parts.'
        : 'Dzień podzielony po skosie na równe części.',
    },
    gradient: {
      title: isEnglish ? 'Gradient A → B' : 'Gradient A → B',
      description: isEnglish
        ? 'A smooth transition from one caregiver to the next.'
        : 'Płynne przejście od koloru jednego opiekuna do drugiego.',
    },
  };

  const directionLabels: Record<CareStripeDirection, string> = {
    right: isEnglish ? 'Right-leaning' : 'Prawoskrętne',
    left: isEnglish ? 'Left-leaning' : 'Lewoskrętne',
    horizontal: isEnglish ? 'Horizontal' : 'Poziome',
    vertical: isEnglish ? 'Vertical' : 'Pionowe',
    bottom: isEnglish ? 'Bottom only' : 'Tylko dolne',
  };

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.icon}>
          <Blend size={20} aria-hidden />
        </span>
        <div>
          <h2>
            {isEnglish ? 'Mixed care days' : 'Dni z niesymetryczną opieką'}
          </h2>
          <p>
            {isEnglish
              ? 'How the calendar paints days when wards stay with different caregivers.'
              : 'Jak kalendarz maluje dni, w których podopieczni są u różnych opiekunów.'}
          </p>
        </div>
      </div>

      <div
        className={`${styles.modeGrid} ${styles.mixGrid}`}
        role='radiogroup'
        aria-label={isEnglish ? 'Mixed care days' : 'Dni z niesymetryczną opieką'}
      >
        {CARE_MIX_MODES.map((mixMode) => {
          const selected = mix.mode === mixMode;
          return (
            <button
              key={mixMode}
              type='button'
              role='radio'
              aria-checked={selected}
              className={`${styles.modeOption} ${selected ? styles.modeOptionSelected : ''}`}
              onClick={() => setMode(mixMode)}
            >
              <span className={styles.radioIndicator}>
                <span />
              </span>
              <span>
                <strong>{copy[mixMode].title}</strong>
                <small>{copy[mixMode].description}</small>
                <span className={styles.mixPreview} aria-hidden>
                  {[2, 3].map((count) => (
                    <span
                      key={count}
                      className={styles.mixPreviewDay}
                      style={{
                        background: mixedCareBackground(
                          sampleColors.slice(0, count),
                          { mode: mixMode, direction: mix.direction }
                        ),
                      }}
                    >
                      {count === 2 ? 12 : 13}
                    </span>
                  ))}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {mix.mode === 'stripes' && (
        <div
          className={styles.mixDirections}
          role='radiogroup'
          aria-label={isEnglish ? 'Stripe direction' : 'Kierunek pasków'}
        >
          {CARE_STRIPE_DIRECTIONS.map((direction) => {
            const selected = mix.direction === direction;
            return (
              <button
                key={direction}
                type='button'
                role='radio'
                aria-checked={selected}
                className={`${styles.mixDirection} ${selected ? styles.mixDirectionSelected : ''}`}
                onClick={() => setDirection(direction)}
              >
                <span
                  className={styles.mixPreviewDay}
                  style={{
                    background: mixedCareBackground(sampleColors.slice(0, 2), {
                      mode: 'stripes',
                      direction,
                    }),
                  }}
                  aria-hidden
                />
                <small>{directionLabels[direction]}</small>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
