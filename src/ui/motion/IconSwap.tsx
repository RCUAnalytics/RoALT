import { Icon, type IconName } from "../Icon";
import { Swap } from "./Morph";

export function IconSwap({ name }: { name: IconName }) {
  return (
    <span style={{ position: "relative", display: "inline-grid", placeItems: "center", width: 16, height: 16 }}>
      <Swap k={name} variant="blur">
        <Icon name={name} size={16} />
      </Swap>
    </span>
  );
}
