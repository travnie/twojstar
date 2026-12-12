// Persisted settings.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

#include "../core/field_policy.h"

namespace starfetch {

FieldPolicy default_policy();
FieldPolicy load_policy();
void save_policy(const FieldPolicy& policy);

}  // namespace starfetch
