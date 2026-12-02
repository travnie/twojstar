using System;
using System.Collections.Generic;

namespace Travny.PaintDotNetIco;

internal static class IcoExportOptions
{
    internal const string PreserveAspectRatio = "Preserve aspect ratio";

    internal static readonly (string Name, int Size)[] Sizes =
    {
        ("16 x 16", 16),
        ("20 x 20", 20),
        ("24 x 24", 24),
        ("32 x 32", 32),
        ("40 x 40", 40),
        ("48 x 48", 48),
        ("64 x 64", 64),
        ("128 x 128", 128),
        ("256 x 256", 256)
    };

    internal static IReadOnlyList<int> SelectSizes(Func<string, bool> isSelected)
    {
        var sizes = new List<int>(Sizes.Length);
        foreach ((string name, int size) in Sizes)
        {
            if (isSelected(name))
            {
                sizes.Add(size);
            }
        }

        // Defensive fallback for invalid options outside the save UI.
        if (sizes.Count == 0)
        {
            sizes.Add(32);
        }

        return sizes;
    }
}
