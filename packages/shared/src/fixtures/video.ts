/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { VideoProject } from "../types";

export const video: VideoProject = {
  postId: "c09",
  title: "3 ways to style a cotton scarf",
  lengthSec: 15,
  ratio: "9:16",
  template: "Lookbook",
  templates: [
    {
      key: "Showcase",
      description: "One product, close-ups"
    },
    {
      key: "Lookbook",
      description: "Looks one after another"
    },
    {
      key: "Slideshow",
      description: "Photos with captions"
    },
    {
      key: "Tips",
      description: "Numbered tips"
    }
  ],
  scenes: [
    {
      n: 1,
      from: 0,
      to: 3,
      productId: "p3",
      text: "1 scarf, 3 ways 🧣",
      transition: "Zoom in"
    },
    {
      n: 2,
      from: 3,
      to: 7,
      productId: "p3",
      text: "Office: loose drape",
      transition: "Slide"
    },
    {
      n: 3,
      from: 7,
      to: 11,
      productId: "p2",
      text: "Café: knotted at the neck",
      transition: "Slide"
    },
    {
      n: 4,
      from: 11,
      to: 15,
      productId: "p3",
      text: "Evening: head wrap · $24",
      transition: "Fade"
    }
  ],
  music: [
    {
      title: "Morning Commute",
      mood: "Upbeat",
      length: "0:30",
      selected: true
    },
    {
      title: "Rainy Day Lofi",
      mood: "Calm",
      length: "0:45",
      selected: false
    },
    {
      title: "Market Bounce",
      mood: "Playful",
      length: "0:30",
      selected: false
    },
    {
      title: "Golden Hour",
      mood: "Warm",
      length: "0:40",
      selected: false
    }
  ],
  render: {
    state: "done",
    steps: ["Prepare scenes", "Add text", "Add music", "Render 1080×1920", "Check quality"]
  }
};
