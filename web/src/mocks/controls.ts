/* Demo switches for mock AI work that the scenario panel can trip (kept apart to avoid import cycles). */
export const studioControls = {
  /** The next video render fails (the music track "doesn't load"). */
  failNextRender: false,
  reset() {
    this.failNextRender = false;
  },
};
