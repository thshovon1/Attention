// One adjustable clock per capture. Avoids page timers slowing down when the recorder tab is hidden.
let timer;
onmessage = ({ data: ms }) => {
  clearInterval(timer);
  timer = setInterval(() => postMessage(performance.timeOrigin + performance.now()), ms);
};
