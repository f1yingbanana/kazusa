export function LoadingRipple({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 44 44"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <g className="wait-ripple-motion">
        {["0s", "-0.9s"].map((begin) => (
          <circle key={begin} cx="22" cy="22" r="1">
            <animate
              attributeName="r"
              begin={begin}
              calcMode="spline"
              dur="1.8s"
              keySplines="0.165 0.84 0.44 1"
              keyTimes="0;1"
              repeatCount="indefinite"
              values="1;20"
            />
            <animate
              attributeName="stroke-opacity"
              begin={begin}
              calcMode="spline"
              dur="1.8s"
              keySplines="0.3 0.61 0.355 1"
              keyTimes="0;1"
              repeatCount="indefinite"
              values="1;0"
            />
          </circle>
        ))}
      </g>
      <circle className="wait-ripple-still" cx="22" cy="22" r="13" />
    </svg>
  );
}
