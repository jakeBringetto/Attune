interface Props {
  readonly fps: number;
}

export default function FpsCounter({ fps }: Props) {
  return (
    <div
      style={{
        position: "fixed",
        top: 12,
        right: 16,
        fontFamily: "monospace",
        fontSize: 13,
        color: "rgba(255,255,255,0.6)",
        pointerEvents: "none",
        userSelect: "none",
      }}
    >
      {fps} FPS
    </div>
  );
}
