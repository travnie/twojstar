using System.Text;
using System.Xml;

namespace Feedboard.Services;

internal static class FeedXmlTests
{
    internal static void Run()
    {
        const string prefix = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><rss><channel><item><title>";
        const string suffix = "</title></item></channel></rss>";
        using var malformed = new MemoryStream(Encoding.UTF8.GetBytes(prefix + "Zażółć\u0008 gęślą\u000b jaźń" + suffix));
        var title = FeedClient.LoadFeedXml(malformed).Descendants("title").Single().Value;
        if (title != "Zażółć gęślą jaźń")
            throw new InvalidOperationException("Failed to recover forbidden XML controls.");

        var valid = "<rss><channel><title>正常\tfeed</title></channel></rss>";
        using var utf16 = new MemoryStream(Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes(valid)).ToArray());
        if (FeedClient.LoadFeedXml(utf16).Descendants("title").Single().Value != "正常\tfeed")
            throw new InvalidOperationException("Valid non-UTF8 XML must remain untouched.");

        Reject(Encoding.UTF8.GetBytes("<rss>\u0008<unclosed>"));
        Reject(Encoding.UTF8.GetBytes("<rss>\0\u0008</rss>"));
        Reject(Encoding.UTF8.GetBytes("<!DOCTYPE rss SYSTEM \"https://example.test/evil.dtd\"><rss>\u0008</rss>"));
        Reject(Encoding.UTF8.GetBytes("<!DOCTYPE rss [<!ENTITY example \"ok\">]><rss>\u0008&example;</rss>"));
        Reject(Encoding.UTF8.GetBytes("<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><rss>\u0008ascii</rss>"));
    }

    private static void Reject(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        try
        {
            FeedClient.LoadFeedXml(stream);
        }
        catch (XmlException)
        {
            return;
        }

        throw new InvalidOperationException("Invalid XML must not be accepted by recovery.");
    }
}
