import java.io.*;
import java.util.*;
import java.util.zip.*;

public class FixApkSlashes {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) {
            System.err.println("Usage: FixApkSlashes <in.apk> <out.apk>");
            System.exit(1);
        }
        File inFile = new File(args[0]);
        File outFile = new File(args[1]);
        byte[] buf = new byte[32768];

        try (ZipFile zf = new ZipFile(inFile);
             ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outFile)))) {
            Enumeration<? extends ZipEntry> entries = zf.entries();
            Set<String> seen = new HashSet<>();
            while (entries.hasMoreElements()) {
                ZipEntry orig = entries.nextElement();
                String fixedName = orig.getName().replace('\\', '/');
                if (!seen.add(fixedName)) continue;

                ZipEntry outEntry = new ZipEntry(fixedName);
                if (orig.getMethod() == ZipEntry.STORED) {
                    outEntry.setMethod(ZipEntry.STORED);
                    outEntry.setSize(orig.getSize());
                    outEntry.setCompressedSize(orig.getCompressedSize());
                    outEntry.setCrc(orig.getCrc());
                } else {
                    outEntry.setMethod(ZipEntry.DEFLATED);
                }
                if (orig.getTime() != -1) outEntry.setTime(orig.getTime());

                zos.putNextEntry(outEntry);
                if (!orig.isDirectory()) {
                    try (InputStream is = zf.getInputStream(orig)) {
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            zos.write(buf, 0, n);
                        }
                    }
                }
                zos.closeEntry();
            }
        }
    }
}
