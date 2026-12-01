package com.ledger.demo;

import com.ledger.Application;
import java.io.PrintStream;
import java.nio.file.Path;
import java.util.Arrays;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.stereotype.Service;

/** Operator-only restoration; there is deliberately no HTTP reset route. */
@Service
public class DemoReset {
    private final SeedService seed;
    private final Path directory;
    private final boolean enabled;

    /** Use the same seed location and pooled PostgreSQL service as normal startup. */
    public DemoReset(SeedService seed, @Value("${ledger.seed-dir:../seed}") String directory,
        @Value("${ledger.demo-reset-enabled:false}") boolean enabled) {
        this.seed = seed;
        this.directory = Path.of(directory);
        this.enabled = enabled;
    }

    /** Fail before touching persistence unless both operator confirmation and the environment gate allow it. */
    public void reset(boolean confirmed) {
        if (!confirmed || !enabled) throw new IllegalStateException("Reset requires --yes and DEMO_RESET_ENABLED=true; stop all backend servers first");
        seed.restoreDemo(directory);
    }

    /** Accept exactly the documented command, never arbitrary Spring property overrides. */
    public static boolean confirmed(String[] args) {
        return args != null && Arrays.equals(args, new String[] {"--yes"});
    }

    /** Return a process-friendly status without logging credentials, SQL values or connection URLs. */
    public static int execute(String[] args, PrintStream output) {
        if (!confirmed(args)) {
            output.println("Usage: DemoReset --yes (DEMO_RESET_ENABLED=true; stop all backend servers first)");
            return 2;
        }
        try (var context = new SpringApplicationBuilder(Application.class).web(WebApplicationType.NONE)
            .run("--spring.main.web-application-type=none", "--ledger.seed-enabled=false")) {
            context.getBean(DemoReset.class).reset(true);
            output.println("Demo restored; demonstration sessions revoked. Unrelated customers preserved.");
            return 0;
        } catch (RuntimeException failure) {
            output.println("Demo reset failed or was denied; no reset transaction committed. Check configuration and original fixtures.");
            return 2;
        }
    }

    /** Launch a web-disabled Spring context, then close pools and exit explicitly. */
    public static void main(String[] args) { System.exit(execute(args, System.out)); }
}
