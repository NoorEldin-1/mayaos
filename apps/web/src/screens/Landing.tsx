'use client';

import MarketingLayout from '@components/Landing/MarketingLayout';
import ChannelStrip from '@components/Kha/ChannelStrip';
import CtaBand from '@components/Kha/CtaBand';
import FaqSplit from '@components/Kha/FaqSplit';
import { GoogleData, WhatItDoes } from '@components/Kha/GoogleData';
import HeroSplit from '@components/Kha/HeroSplit';
import Idea from '@components/Kha/Idea';
import { ABOUT_MAYAOS } from '@/lib/brand';

export default function Landing() {
    return (
        <MarketingLayout title="MayaOS" description={ABOUT_MAYAOS}>
            <HeroSplit />
            <Idea />
            <WhatItDoes />
            <ChannelStrip />
            <GoogleData />
            <FaqSplit />
            <CtaBand />
        </MarketingLayout>
    );
}
