const express = require('express');
const router = express.Router();
const crypto = require('crypto');

// Stripe webhook (for payment confirmations)
router.post('/stripe', (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    try {
        // In production, verify webhook signature
        // event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
        
        // For development, just log the event
        console.log('Webhook received:', req.body);
        event = req.body;
    } catch (err) {
        console.error('Webhook signature verification failed:', err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Handle the event
    switch (event.type) {
        case 'payment_intent.succeeded':
            handlePaymentSuccess(event.data.object);
            break;
        case 'payment_intent.payment_failed':
            handlePaymentFailure(event.data.object);
            break;
        default:
            console.log(`Unhandled event type ${event.type}`);
    }

    res.json({ received: true });
});

// PayPal webhook
router.post('/paypal', (req, res) => {
    const body = req.body;
    console.log('PayPal webhook received:', body);

    // Verify webhook signature (in production)
    // const webhookId = 'YOUR_WEBHOOK_ID';
    // const isValid = verifyPayPalWebhook(req, webhookId);
    
    switch (body.event_type) {
        case 'PAYMENT.CAPTURE.COMPLETED':
            handlePayPalPaymentSuccess(body);
            break;
        case 'PAYMENT.CAPTURE.DENIED':
            handlePayPalPaymentFailure(body);
            break;
        default:
            console.log(`Unhandled PayPal event: ${body.event_type}`);
    }

    res.json({ received: true });
});

// Helper function to handle successful payment
function handlePaymentSuccess(paymentIntent) {
    console.log('Payment succeeded:', paymentIntent.id);
    
    // Update order status in database
    const orderId = paymentIntent.metadata?.orderId;
    if (orderId) {
        req.db.query(
            'UPDATE orders SET payment_status = "paid", transaction_id = ? WHERE id = ?',
            [paymentIntent.id, orderId],
            (err) => {
                if (err) console.error('Error updating order:', err);
            }
        );
    }
}

// Helper function to handle failed payment
function handlePaymentFailure(paymentIntent) {
    console.log('Payment failed:', paymentIntent.id);
    
    const orderId = paymentIntent.metadata?.orderId;
    if (orderId) {
        req.db.query(
            'UPDATE orders SET payment_status = "failed" WHERE id = ?',
            [orderId],
            (err) => {
                if (err) console.error('Error updating order:', err);
            }
        );
    }
}

// Helper function for PayPal success
function handlePayPalPaymentSuccess(data) {
    console.log('PayPal payment succeeded:', data.id);
    // Similar logic to update order
}

// Helper function for PayPal failure
function handlePayPalPaymentFailure(data) {
    console.log('PayPal payment failed:', data.id);
}

// Test webhook endpoint (for development)
router.post('/test', (req, res) => {
    console.log('Test webhook received:', req.body);
    res.json({ 
        success: true, 
        message: 'Test webhook received',
        data: req.body 
    });
});

module.exports = router;