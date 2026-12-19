using PaintDotNet;
using PaintDotNet.Effects;
using PaintDotNet.PropertySystem;
using System;
using System.Collections.Generic;
using System.Threading;

namespace PaintDotNet.AI;

[PluginSupportInfo(typeof(PluginSupportInfo))]
public sealed class AiDenoiseEffect : ImageRestorationEffectBase
{
    private const string ModelFileName = "scunet_color_real_psnr_fp16.onnx";

    private static readonly Lazy<ImageModelSession> SharedSession = new(
        () => new ImageModelSession(
            ModelPath.Resolve(typeof(AiDenoiseEffect), ModelFileName),
            InferenceSessionOptions.SimplifiedLayerNormFusionOptimizer),
        LazyThreadSafetyMode.ExecutionAndPublication);

    public AiDenoiseEffect()
        : base("AI Denoise", 75)
    {
    }

    private enum DenoisePropertyNames
    {
        FastMode
    }

    // Full quality: 128 px of context around each 128 px tile (384 px model input), seam-safe.
    // Fast mode: 32 px of context (192 px input, a multiple of SCUNet's 64 px stride), about 4x fewer
    // model pixels per tile at the cost of possible faint tile seams.
    private const int FullContextRadius = 128;
    private const int FastContextRadius = 32;

    private bool fastMode;

    private protected override ImageModelSession Session => SharedSession.Value;

    protected override int ContextRadius => fastMode ? FastContextRadius : FullContextRadius;

    protected override void OnAddProperties(List<Property> properties)
    {
        properties.Add(new BooleanProperty(DenoisePropertyNames.FastMode, false));
    }

    protected override void OnReadProperties(PropertyBasedEffectConfigToken token)
    {
        fastMode = token.GetProperty<BooleanProperty>(DenoisePropertyNames.FastMode)!.Value;
    }
}
