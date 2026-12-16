export type Side = "left" | "right";

export const asSide = (value: string | null, fallback: Side): Side =>
  value === "left" || value === "right" ? value : fallback;

export interface AudioSession {
  pid: number;
  name: string;
  process_path: string | null;
  volume: number;
  is_muted: boolean;
}

export interface OutputDevice {
  id: string;
  name: string;
  is_default: boolean;
}
