const { WaBinding, WaPhone } = require("../models/waBinding.model");

const choices = ["orderUpdates", "offers"];
const off = { orderUpdates: false, offers: false };

function record(binding, changes, source) {
  for (const type of choices) {
    if (!Object.hasOwn(changes, type) || binding[type] === changes[type]) continue;
    binding[type] = changes[type];
    binding.consentHistory.push({
      type, granted: changes[type], source, textVersion: "v1", at: new Date(),
    });
  }
}

async function changePhone(user, phone) {
  const binding = await WaBinding.findById(user) || new WaBinding({ _id: user, user });
  const previous = binding.phone;
  if (previous === phone || (!phone && !previous)) return binding;

  // A retry can reuse its own orphaned claim. A different owner cannot
  // match the filter, so MongoDB rejects the upsert on the unique _id.
  if (phone) {
    await WaPhone.updateOne({ _id: phone, user }, { $setOnInsert: { user } }, { upsert: true });
  }
  try {
    record(binding, off, "unlink");
    binding.phone = phone;
    binding.verifiedAt = phone ? new Date() : null;
    await binding.save();
  } catch (error) {
    // A lost acknowledgement can look like a failed save after it committed.
    if (phone && !await WaBinding.exists({ user, phone })) {
      await WaPhone.deleteOne({ _id: phone, user });
    }
    throw error;
  }
  if (previous) await WaPhone.deleteOne({ _id: previous, user });
  return binding;
}

async function changeConsent(filter, changes, source) {
  const binding = await WaBinding.findOne(filter);
  if (!binding?.phone) return null;
  record(binding, changes, source);
  if (binding.isModified()) await binding.save();
  return binding;
}

module.exports = { choices, off, changePhone, changeConsent };
