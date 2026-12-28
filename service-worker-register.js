const PRJ_ROOT_S = "./";

if ("serviceWorker" in navigator) {
    const logStatus = () => {
        console.log(
            navigator.onLine
                ? "Currently ONLINE"
                : "Currently OFFLINE"
        );
    };

    logStatus();

    window.addEventListener("online", () => {
        logStatus();

        navigator.serviceWorker.controller?.postMessage(
            "UPDATE_CACHE"
        );
    });

    window.addEventListener("offline", logStatus);

    window.addEventListener("load", async () => {
        try {
            const registration =
                await navigator.serviceWorker.register(
                    `${PRJ_ROOT_S}service-worker.js`,
                    { scope: PRJ_ROOT_S }
                );

            await registration.update();

        } catch (error) {
            console.error("Service Worker registration failed:", error);
        }
    });
}