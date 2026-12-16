package com.teer.driver;

import com.getcapacitor.BridgeActivity;
import me.pushy.sdk.Pushy;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerPlugin(PushyPlugin.class);
        Pushy.listen(this);
    }
}
