import { Bluetooth, Headphones, Smartphone, Usb } from 'lucide-react';
import { EqBands } from '../services/audioEngine';
import { DirectUsbCapability } from '../services/directUsbAudioBridge';
import { OutputDeviceType, OutputRoute } from '../types/audio';

interface DirectUsbSessionInfo {
  active: boolean;
  sampleRate?: number;
  bitDepth?: number;
  deviceLabel?: string;
}

interface HardwareRoutingPanelProps {
  routes: OutputRoute[];
  activeRoute: OutputRoute;
  onSelectOutput: (id: OutputDeviceType) => void;
  outputNotice?: string | null;
  eq: EqBands;
  onChangeEq: (eq: EqBands) => void;
  preampDb: number;
  onChangePreampDb: (db: number) => void;
  onMaxPhoneVolume?: () => void;
  directUsbEnabled?: boolean;
  onToggleDirectUsb?: (enabled: boolean) => void;
  directUsbCapability?: DirectUsbCapability | null;
  directUsbSession?: DirectUsbSessionInfo | null;
}

function OutputIcon({ id }: { id: OutputDeviceType }) {
  switch (id) {
    case 'headphone_jack':
      return <Headphones className="w-4 h-4 shrink-0" />;
    case 'usb_c':
      return <Usb className="w-4 h-4 shrink-0" />;
    case 'bluetooth':
      return <Bluetooth className="w-4 h-4 shrink-0" />;
    case 'device_speaker':
    default:
      return <Smartphone className="w-4 h-4 shrink-0" />;
  }
}

const OUTPUT_LABELS: Record<OutputDeviceType, string> = {
  device_speaker: 'Speaker',
  headphone_jack: 'Headphone Jack',
  bluetooth: 'Bluetooth',
  usb_c: 'USB-C',
};

function formatSampleRateLabel(hz?: number): string {
  if (!hz || hz <= 0) return '';
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

export function HardwareRoutingPanel({
  routes,
  activeRoute,
  onSelectOutput,
  outputNotice,
  eq,
  onChangeEq,
  preampDb,
  onChangePreampDb,
  onMaxPhoneVolume,
  directUsbEnabled = false,
  onToggleDirectUsb,
  directUsbCapability,
  directUsbSession,
}: HardwareRoutingPanelProps) {
  const orderedIds: OutputDeviceType[] = [
    'device_speaker',
    'headphone_jack',
    'bluetooth',
    'usb_c',
  ];

  const isFlat = eq.bass === 0 && eq.mid === 0 && eq.treble === 0 && preampDb === 0;
  const isBitPerfectActive = Boolean(directUsbSession?.active);

  return (
    <div className="space-y-5">
      {/* Tone: Bass / Midrange / Treble + Preamp */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Tone
            </h3>
            {isBitPerfectActive && (
              <span className="text-[11px] text-amber-400/90 truncate">
                Bypassed in Direct USB-C PCM
              </span>
            )}
          </div>
          {!isFlat && (
            <button
              type="button"
              onClick={() => {
                onChangeEq({ bass: 0, mid: 0, treble: 0 });
                onChangePreampDb(0);
              }}
              className="text-xs text-amber-400 hover:underline shrink-0"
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

        <div className="pt-1 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">Preamp Boost</span>
            <span className="font-mono tabular-nums text-amber-400">
              +{preampDb} dB
            </span>
          </div>
          <input
            type="range"
            aria-label="Preamp Boost"
            min={0}
            max={12}
            step={1}
            value={preampDb}
            onChange={(e) => onChangePreampDb(Number(e.target.value))}
            className="apollo-range w-full bg-white/10 rounded-full h-1"
          />
        </div>
      </section>

      {/* Output: Speaker / Headphone Jack / Bluetooth / USB-C */}
      <section className="space-y-2.5 pt-2 border-t border-white/8">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Output
          </h3>
          <div className="flex items-center gap-3 min-w-0">
            {activeRoute.sublabel && activeRoute.sinkId && activeRoute.sinkId !== 'default' && (
              <span className="text-[11px] text-zinc-400 truncate max-w-[160px]">
                {activeRoute.sublabel}
              </span>
            )}
            {onMaxPhoneVolume && (
              <button
                type="button"
                onClick={onMaxPhoneVolume}
                className="text-xs text-amber-400 hover:underline whitespace-nowrap shrink-0"
              >
                Max Phone Vol
              </button>
            )}
          </div>
        </div>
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
                  <span className="truncate">{OUTPUT_LABELS[route.id]}</span>
                  {route.connected && !isSelected && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                    />
                  )}
                </button>
              );
            })}
        </div>

        {onToggleDirectUsb && (
          <div className="pt-1">
            <div className="rounded-xl bg-[#181B21] border border-white/8 px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-zinc-200">
                  Direct USB-C PCM (Android 14+)
                </p>
                <p
                  className={`text-[11px] truncate ${
                    isBitPerfectActive ? 'text-amber-400' : 'text-zinc-400'
                  }`}
                >
                  {isBitPerfectActive
                    ? `Bit-perfect active · ${formatSampleRateLabel(
                        directUsbSession?.sampleRate
                      )} / ${directUsbSession?.bitDepth ?? 16}-bit`
                    : directUsbEnabled
                      ? directUsbCapability?.reason ||
                        'Activates for local files when USB-C DAC supports bit-perfect'
                      : 'Off — uses standard mixer & Tone EQ'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={directUsbEnabled}
                aria-label="Direct USB-C PCM (Android 14+)"
                onClick={() => onToggleDirectUsb(!directUsbEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  directUsbEnabled ? 'bg-amber-500' : 'bg-white/12'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-zinc-950 transition-transform ${
                    directUsbEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {outputNotice && (
          <p className="text-xs text-amber-300/90">{outputNotice}</p>
        )}
      </section>
    </div>
  );
}


