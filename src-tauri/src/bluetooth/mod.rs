//! Bluetooth device management for the notch's Bluetooth view: paired devices
//! with their type, connection and battery; connecting and disconnecting
//! headphones and speakers; pairing new devices, with PIN prompts answered in
//! Bloom's own UI; and removing devices.
//!
//! Windows has no public "connect this device" call. Audio devices are the
//! exception: their Bluetooth audio driver accepts a one-shot reconnect or
//! disconnect request, the same one the Settings app sends. Other devices
//! (mice, keyboards, phones) connect themselves when they're in use, so they
//! show their status and can be removed, but aren't connected from here.

mod devices;
mod notifications;
mod pairing;
mod types;
#[cfg(test)]
mod tests;

pub use devices::*;
pub use notifications::*;
pub use pairing::*;
