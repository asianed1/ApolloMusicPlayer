import { Bluetooth, Headphones, Smartphone, Usb } from 'lucide-react';
import { EqBands } from '../services/audioEngine';
import { OutputDeviceType, OutputRoute } from '../types/audio';

interface HardwareRoutingPanelProps {
  routes: OutputRoute[];
  activeRoute: OutputRoute;
  onSelectOutput: (id: OutputDeviceType) => void;
  eq: EqBands;
  onChangeEq: (eq: EqBands) => void;
}

function OutputIcon({ id }: { id: OutputDeviceType }) {
  switch (id) {
    case 'headphone_jack':
      return <Headphones className="w-4 h-4" />;
    case 'usb_c':
      return <Usb className="w-4 h-4" />;
    case 'bluetooth':
      return <Bluetooth className="w-4 h-4" />;
    case 'device_speaker':
    default:
      return <Smartphone className="w-4 h-4" />;
  }
}

const OUTPUT_LABELS: Record<OutputDeviceType, string> = {
  device_speaker: 'Speaker',
  headphone_jack: 'Headphone Jack',
  bluetooth: 'Bluetooth',
  usb_c: 'USB-C',
};

export function HardwareRoutingPanel({
  routes,
  activeRoute,
  onSelectOutput,
  eq,
  onChangeEq,
}: HardwareRoutingPanelProps) {
  const orderedIds: OutputDeviceType[] = [
    'device_speaker',
    'headphone_jack',
    'bluetooth',
    'usb_c',
  ];

  const isFlat = eq.bass === 0 && eq.mid === 0 && eq.treble === 0;

  return (
    <div className="space-y-5">
      {/* Tone: Bass / Midrange / Treble */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Tone
          </h3>
          {!isFlat && (
            <button
              type="button"
              onClick={() => onChangeEq({ bass: 0, mid: 0, treble: 0 })}
              className="text-xs text-amber-400 hover:underline"
            >
              Reset
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4">
          {(
            [
              { key: 'bass', label: 'Bass' },
              { key: 'mid', label: 'Midrange' },
              { key: 'treble', label: 'Treble' },
            ] as const
          ).map((band) => (
            <div key={band.key} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300">{band.label}</span>
                <span className="font-mono tabular-nums text-zinc-400">
                  {eq[band.key] > 0 ? `+${eq[band.key]}` : eq[band.key]}
                </span>
              </div>
              <input
                type="range"
                aria-label={band.label}
                min={-6}
                max={6}
                step={1}
                value={eq[band.key]}
                onChange={(e) =>
                  onChangeEq({ ...eq, [band.key]: Number(e.target.value) })
                }
                className="apollo-range w-full bg-white/10 rounded-full h-1"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Output: Speaker / Headphone Jack / Bluetooth / USB-C */}
      <section className="space-y-2.5 pt-2 border-t border-white/8">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Output
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {orderedIds
            .map((id) => routes.find((r) => r.id === id))
            .filter((r): r is OutputRoute => Boolean(r))
            .map((route) => {
              const isSelected = route.id === activeRoute.id;
              return (
                <button
                  key={route.id}
                  type="button"
                  onClick={() => onSelectOutput(route.id)}
                  className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                    isSelected
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'bg-[#181B21] text-zinc-300 hover:bg-white/10 border border-white/8'
                  }`}
                >
                  <OutputIcon id={route.id} />
                  <span>{OUTPUT_LABELS[route.id]}</span>
                </button>
              );
            })}
        </div>
      </section>
    </div>
  );
}
