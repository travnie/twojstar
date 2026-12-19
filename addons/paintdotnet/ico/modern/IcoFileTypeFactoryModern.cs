using PaintDotNet.FileTypes;

namespace PaintDotNet.Ico;

public sealed class IcoFileTypeFactoryModern : IFileTypeFactory
{
    public IFileType[] CreateFileTypes(IFileTypeHost host) =>
        new IFileType[] { new IcoFileTypeModern(host) };
}
