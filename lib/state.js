export const initialState = Object.freeze({ enabled: false, zoom: 1 });

export function clampZoom(value) {
  return Math.max(1, Math.min(3, Math.round(value * 4) / 4));
}

export function reduceState(state, action) {
  switch (action.type) {
    case "SET_ENABLED":
      return { ...state, enabled: Boolean(action.enabled) };
    case "TOGGLE":
      return { ...state, enabled: !state.enabled };
    case "ZOOM":
      return { ...state, zoom: clampZoom(state.zoom + action.delta) };
    case "CLOSE":
      return { ...state, enabled: false };
    default:
      return state;
  }
}
