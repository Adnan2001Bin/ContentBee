/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { TelegramMessage } from "../types";

export const telegram: TelegramMessage[] = [
  {
    id: "tg1",
    kind: "system",
    at: "2026-04-06T00:00",
    text: "Monday, 6 April"
  },
  {
    id: "tg2",
    kind: "bot",
    at: "2026-04-06T08:00",
    text: "☀️ Good morning, Nadia! Today: 1 post publishing at 10:00, 2 waiting for you, 1 scheduled for tonight."
  },
  {
    id: "tg3",
    kind: "bot",
    at: "2026-04-06T09:01",
    text: "✅ Published on Facebook: “Good morning!”.",
    linkPostId: "c06"
  },
  {
    id: "tg4",
    kind: "preview",
    at: "2026-04-06T09:30",
    text: "New post for Instagram · today 20:00 · Quality 92/100",
    postId: "c08",
    buttons: [
      {
        label: "✅ Approve",
        action: "approve"
      },
      {
        label: "✏️ Edit",
        action: "edit"
      },
      {
        label: "❌ Reject",
        action: "reject"
      },
      {
        label: "🖼 New image",
        action: "new_image"
      },
      {
        label: "🕒 Change time",
        action: "change_time"
      }
    ]
  },
  {
    id: "tg5",
    kind: "me",
    at: "2026-04-06T09:34",
    text: "make the caption shorter and add the price"
  },
  {
    id: "tg6",
    kind: "bot",
    at: "2026-04-06T09:34",
    text: "✏️ Here is a shorter version:\n“New cotton tunic 🌿 $54 · S–XL. Breathable and easy for warm days. Tap the link in bio!”",
    postId: "c08",
    buttons: [
      {
        label: "✅ Approve",
        action: "approve"
      },
      {
        label: "↩️ Undo",
        action: "undo"
      },
      {
        label: "✏️ Edit again",
        action: "edit_again"
      }
    ]
  },
  {
    id: "tg7",
    kind: "preview",
    at: "2026-04-06T09:40",
    text: "New reel for Instagram · Tue 20:30 · Quality 89/100",
    postId: "c09",
    buttons: [
      {
        label: "✅ Approve",
        action: "approve"
      },
      {
        label: "✏️ Edit",
        action: "edit"
      },
      {
        label: "❌ Reject",
        action: "reject"
      },
      {
        label: "🎬 New video",
        action: "new_video"
      },
      {
        label: "🕒 Change time",
        action: "change_time"
      }
    ]
  },
  {
    id: "tg8",
    kind: "bot",
    at: "2026-04-06T09:55",
    text: "⚠️ Your Instagram connection ends in 5 days (Sat 11 Apr). Reconnect so Saturday’s lookbook can go out.",
    buttons: [
      {
        label: "🔗 Reconnect now",
        action: "reconnect"
      },
      {
        label: "⏰ Remind me tomorrow",
        action: "remind_later"
      }
    ]
  }
];
