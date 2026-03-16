import { useEffect, useRef, useState } from "react";
import { startLoop } from "./render/webgl/loop";
import { initAudio } from "./audio/capture";
import FpsCounter from "./ui/FpsCounter";
import sumiFlowSrc from "./styles/sumi_flow.attune?raw";
import type { LoopHandle } from "./render/webgl/loop";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fps, setFps] = useState(0);
  const [started, setStarted] = useState(false);
  const loopHandleRef = useRef<LoopHandle | null>(null);

  const handleStart = async () => {
    const canvas = canvasRef.current!;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const audioHandle = await initAudio();
    loopHandleRef.current = startLoop(canvas, audioHandle, sumiFlowSrc, setFps);
    setStarted(true);
  };

  useEffect(() => {
    return () => {
      loopHandleRef.current?.stop();
    };
  }, []);

  return (
    <>
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100vw", height: "100vh" }}
      />
      {!started && (
        <div
          onClick={handleStart}
          style={{
            position: "fixed",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            color: "white",
            fontSize: "1.5rem",
            background: "rgba(0,0,0,0.8)",
          }}
        >
          click to start
        </div>
      )}
      <FpsCounter fps={fps} />
    </>
  );
}
