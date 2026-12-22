/**
 * The icons a room or a network can carry. The names are a fixed list, the same
 * one the app's back end keeps (ROOM_ICONS in pb/pb_hooks/net_util.js). A room
 * with no icon of its own is drawn with the plain mark for its kind.
 */
import { BookOpen, Briefcase, Calendar, Camera, Code, Coffee, Dumbbell, Flag, Gamepad2, Gift, Globe, GraduationCap, Hammer, Hash, Heart, Home, Leaf, MapPin, Music, Network, Palette, Plane, Rocket, ShoppingCart, Star, Stethoscope, Trophy, Truck, Users, Utensils, Wallet } from "lucide-react";

const ICONS = {
  briefcase: Briefcase,
  book: BookOpen,
  calendar: Calendar,
  camera: Camera,
  code: Code,
  coffee: Coffee,
  dumbbell: Dumbbell,
  flag: Flag,
  gamepad: Gamepad2,
  gift: Gift,
  globe: Globe,
  graduation: GraduationCap,
  hammer: Hammer,
  heart: Heart,
  home: Home,
  leaf: Leaf,
  "map-pin": MapPin,
  music: Music,
  palette: Palette,
  plane: Plane,
  rocket: Rocket,
  cart: ShoppingCart,
  star: Star,
  stethoscope: Stethoscope,
  trophy: Trophy,
  truck: Truck,
  utensils: Utensils,
  wallet: Wallet,
};
const NAMES = Object.keys(ICONS);
const has = (name) => Object.prototype.hasOwnProperty.call(ICONS, name);

/** The icon to draw: the one chosen, or the plain mark for a group, a public room or a network. */
export function iconFor(icon, kind) {
  if (has(icon)) return ICONS[icon];
  return kind === "network" ? Network : kind === "public" ? Hash : Users;
}

/** Choose one of the icons, or the plain mark. `onPick` gets the icon's name, or "none". */
export function IconPicker({ value, kind, onPick }) {
  const Plain = iconFor("", kind);
  const chosen = has(value) ? value : "";
  return (
    <div className="icons" role="radiogroup" aria-label="Icon">
      <button type="button" role="radio" aria-checked={chosen === ""} className={chosen === "" ? "on" : ""} title="Plain" aria-label="Plain" onClick={() => onPick("none")}>
        <Plain className="ic" aria-hidden="true" />
      </button>
      {NAMES.map((name) => {
        const Icon = ICONS[name];
        return (
          <button key={name} type="button" role="radio" aria-checked={chosen === name} className={chosen === name ? "on" : ""} title={name} aria-label={name} onClick={() => onPick(name)}>
            <Icon className="ic" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
