using PaintDotNet.PropertySystem;
using System.Collections.Generic;
using System.Linq;

namespace Travny.PaintDotNetIco;

internal static class IcoSaveProperties
{
    internal static PropertyCollection Create()
    {
        var properties = new List<Property>
        {
            new BooleanProperty(IcoExportOptions.PreserveAspectRatio, true)
        };
        var rules = new List<PropertyCollectionRule>();

        foreach ((string name, int _) in IcoExportOptions.Sizes)
        {
            properties.Add(new BooleanProperty(name, true));

            // Keep the last selected size checked.
            var otherSelections = IcoExportOptions.Sizes
                .Where(option => option.Name != name)
                .Select(option => ((object)option.Name, (object?)true))
                .ToArray();
            rules.Add(new ReadOnlyBoundToNameValuesRule(name, true, otherSelections));
        }

        return new PropertyCollection(properties, rules);
    }
}
