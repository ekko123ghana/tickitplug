# TickitPlug

A peer-to-peer event ticket resale web application built for Ghana, hosted on GitHub Pages.

## Live Demo
- **Site:** https://ekko123ghana.github.io/tickitplug/

## Key Features
- **Event Discovery & Search (`index.html`):** Browse available events, search listings, and navigate to event details.
- **Event Listings & Handover Filtering (`event.html`):** View tickets for a selected event, filter by handover method, and start a purchase.
- **Ticket Listing & Fee Calculator (`sell.html`):** List tickets for preset or custom events with gate-price cap enforcement, a **0% buyer fee**, a **10% seller fee** (**90% seller payout**), and live calculation updates.
- **Purchase, Payment Hold & Handover Workflow (`checkout.html`):** Walk through buy requests, seller confirmation, locking payment, in-person handover coordination (`Public Meetup` or `Venue Gate`), chat, and payout release confirmation.

## How State Works
- All listings, orders, and chat states are persisted client-side in the browser via `localStorage` (`tickitplug_listings_v1`, `tickitplug_orders_v1`, and related keys).
- No external backend server or live payment gateway is connected in this static prototype.
